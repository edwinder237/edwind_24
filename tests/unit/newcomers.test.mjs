// Run with: node --test tests/unit/newcomers.test.mjs
// Somebody who is signed in and belongs to no organization. Only a newcomer, who never belonged to one,
// gets through, and only on the routes of the onboarding. The real routes behind the real session check;
// only the sign-in service is a stand-in, which knows the memberships a test gives it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
let memberships;
let asked;
globalThis.fetch = async (request, options = {}) => {
  const { pathname } = new URL(String(request?.url ?? request));
  asked.push(`${options.method ?? 'GET'} ${pathname}`);
  if (pathname.endsWith('/organization_memberships')) return Response.json({ object: 'list', data: memberships, list_metadata: {} });
  const id = pathname.match(/^\/user_management\/users\/(.+)$/)?.[1];
  if (id) return Response.json({ object: 'user', id, email: 'sam@two.test', email_verified: true, first_name: 'Sam', last_name: 'S' });
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const { createHandler } = await import('../../src/lib/api/createHandler.js');
const { isNewcomer } = await import('../../src/lib/onboarding/newcomers.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');

const REFUSAL = { error: 'No organization membership found', message: 'No organization membership found', code: 'ORGANIZATION_ACCESS_DENIED', statusCode: 403 };
const HAS_LEFT = { error: 'Your account has been deactivated', message: 'Your account has been deactivated', code: 'ACCOUNT_INACTIVE', statusCode: 401 }; // signed out, with the notice for it
const PAGES = new URL('../../src/pages/api/', import.meta.url);

let number = 0;
/** Somebody without a membership at the sign-in service, with what the records here say of them */
function somebody({ user = {}, rows = [], organizations = [], listed = [] } = {}) {
  number += 1;
  const id = `person-${number}`;
  const tables = twoOrganizations();
  tables.user.push({ id, workos_user_id: `w-${number}`, email: 'sam@two.test', username: id, name: 'Sam S', firstName: 'Sam', lastName: 'S', password: 'x', isActive: true, deletedAt: null, sub_organizationId: null, info: { onboardingComplete: false }, updatedAt: new Date(0), ...user });
  rows.forEach(([organizationId, status], index) => tables.organization_memberships.push({ id: `${id}-${index}`, userId: id, organizationId, workos_membership_id: `m-${id}-${index}`, workos_role: 'admin', status, updatedAt: new Date(0) }));
  organizations.forEach((row, index) => tables.organizations.push({ id: `${id}-org-${index}`, title: 'Made', workos_org_id: `w-${id}-org-${index}`, createdBy: id, updatedby: id, status: 'active', deletedAt: null, info: {}, ...row }));
  store = createSchemaDb(tables);
  // As the shared client does: a deleted record is found only when asked for
  for (const table of ['user', 'organizations']) {
    for (const method of ['findUnique', 'findFirst', 'findMany', 'count']) {
      const find = store.db[table][method];
      store.db[table][method] = (args = {}) => (method === 'findUnique' ? store.db[table].findFirst({ ...args, where: { deletedAt: null, ...args.where } }) : find({ ...args, where: { deletedAt: null, ...args.where } }));
    }
  }
  memberships = listed.map((organization_id, index) => ({ object: 'organization_membership', id: `m-${id}-${index}`, user_id: `w-${number}`, organization_id, status: 'active', role: { slug: 'admin' } }));
  asked = [];
  return { id, workosUserId: `w-${number}` };
}

const chosen = (organizationId) => `edwind_current_org=${encodeURIComponent(encrypt({ organizationId }))}`;
async function call(route, { workosUserId }, { method = 'GET', body = {}, query = {}, cookies = [] } = {}) {
  const handler = typeof route === 'function' ? route : (await import(`../../src/pages/api/${route}.js`)).default;
  const res = makeRes();
  const cookie = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: workosUserId, sessionId: 'made-up' })}`, 'csrf-token=made-up', ...cookies].join('; ');
  const { log, error, warn } = console;
  Object.assign(console, { log() {}, error() {}, warn() {} });
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res).finally(() => Object.assign(console, { log, error, warn }));
  return { status: res.statusCode, body: res.body };
}

/** The routes for somebody who may not have chosen an organization, each with a request it would take */
const FOR_NEWCOMERS = { user: 'GET', 'auth/in-use': 'POST', 'onboarding/complete': 'POST', 'onboarding/confirm-email': 'POST' };
const FOR_MEMBERS = {
  'auth/sign-out-everywhere': ['POST'],
  'calendar-integrations/[id]/disconnect': ['POST', { query: { id: '1' } }],
  'calendar-integrations/google/connect': ['GET'],
  'calendar-integrations/index': ['GET'],
  'calendar-integrations/microsoft/connect': ['GET'],
  'calendar-integrations/sync': ['POST'],
  'organization/initialize-session': ['POST'],
  'organization/list-organizations': ['GET'],
  'organization/list-parent-organizations': ['GET'],
  'organization/switch-organization': ['POST', { body: { subOrganizationId: 1001 } }],
  'organization/switch-parent-organization': ['POST', { body: { organizationId: 'own-org' } }],
  'user/profile': ['GET'],
};

/** Somebody without an organization who is not a newcomer */
const NOT_NEW = {
  'was removed': { user: { sub_organizationId: 1001 }, rows: [['own-org', 'inactive']] },
  'was removed, and has no part of it left on their record': { rows: [['own-org', 'inactive']] },
  'has a membership here that the sign-in service did not list': { rows: [['own-org', 'active']] },
  'has only a part of an organization on their record': { user: { sub_organizationId: 1001 } },
  'finished an onboarding before': { user: { info: { onboarding: { state: 'done', organizationId: 'gone' } } } },
  'has an organization at the sign-in service that is deleted here': { user: { sub_organizationId: 1001 }, listed: ['w-deleted'] },
  'was removed while a new onboarding is open': { user: { info: { onboarding: { state: 'creating', organizationId: 'another' } } }, rows: [['own-org', 'inactive']] },
  'made an organization that was switched off': { organizations: [{ status: 'inactive' }] },
  'made an organization that was deleted': { organizations: [{ deletedAt: new Date() }] },
};

test('the lists above are complete: every route with scope auth is on one of them', () => {
  const found = { newcomers: [], members: [] };
  for (const file of globSync('**/*.js', { cwd: PAGES })) {
    const text = readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), PAGES), 'utf8');
    const name = file.replace(/\.js$/, '');
    if (/newcomers:/.test(text)) found.newcomers.push(name);
    else if (/scope: 'auth'/.test(text)) found.members.push(name);
  }
  assert.deepEqual(found.newcomers.sort(), Object.keys(FOR_NEWCOMERS).sort());
  assert.deepEqual(found.members.sort(), Object.keys(FOR_MEMBERS).sort());
});

test('a newcomer reads their own details, also with the organization cookie of somebody else', async () => {
  for (const cookies of [[], [chosen('own-org')], [chosen('foreign-org')]]) {
    const { status, body } = await call('user', somebody(), { cookies });
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual([body.email, body.sub_organizationId, body.organizationId, body.organizationName, body.permissions, body.memberships, body.appRole], ['sam@two.test', null, undefined, '', [], [], null]);
    assert.deepEqual([body.subscription.status, body.subscription.ownerBypass, body.info.onboardingComplete], ['incomplete', undefined, false]);
    assert.doesNotMatch(JSON.stringify(body), /own-|foreign-/i);
  }
});

test('a newcomer gets as far as the onboarding, which is paused', async () => {
  const before = somebody();
  for (const route of ['onboarding/complete', 'onboarding/confirm-email']) {
    const tables = structuredClone(store.tables);
    const { status, body } = await call(route, before, { method: 'POST', body: { organizationName: 'New', email: 'sam@two.test', code: '123456' } });
    assert.deepEqual([status, body.paused], [503, true], route);
    assert.deepEqual(store.tables, tables);
  }
});

test('an unfinished onboarding can be gone on with', async () => {
  const id = `person-${number + 1}`;
  const onboarding = { state: 'creating', claimId: 'c', attemptId: 'a', startedAt: new Date(0).toISOString(), organizationId: `${id}-org-0` };
  const person = somebody({ user: { info: { onboarding } }, rows: [[`${id}-org-0`, 'inactive']], organizations: [{ info: { createdByOnboarding: { userId: id, attemptId: 'a' } } }] });
  assert.equal((await call('user', person)).status, 200);
});

test('the other routes refuse a newcomer as before, and touch nothing', async () => {
  for (const [route, [method, request]] of Object.entries(FOR_MEMBERS)) {
    for (const cookies of [[], [chosen('own-org')]]) {
      const person = somebody();
      const before = structuredClone(store.tables);
      assert.deepEqual(await call(route, person, { method, ...request, cookies }), { status: 403, body: REFUSAL }, route);
      assert.deepEqual(store.tables, before, route);
    }
  }
});

test('nobody else without an organization gets through on any of the routes', async () => {
  const all = { ...Object.fromEntries(Object.entries(FOR_NEWCOMERS).map(([route, method]) => [route, [method, { body: { organizationName: 'New' } }]])), ...FOR_MEMBERS };
  for (const [who, given] of Object.entries(NOT_NEW)) {
    for (const [route, [method, request]] of Object.entries(all)) {
      const person = somebody(given);
      const people = structuredClone(store.tables.user);
      const { status, body } = await call(route, person, { method, ...request, cookies: [chosen('own-org')] });
      const refusal = given.rows ? HAS_LEFT : REFUSAL;
      assert.deepEqual([status, body], [refusal.statusCode, refusal], `${who}: ${route}`);
      assert.deepEqual(store.tables.user, people);
      assert.ok(!asked.some((what) => !what.startsWith('GET')), 'nothing is changed at the sign-in service');
    }
  }
});

test('somebody who is switched off or deleted stays refused', async () => {
  for (const user of [{ isActive: false }, { deletedAt: new Date() }]) {
    for (const [route, method] of Object.entries(FOR_NEWCOMERS)) {
      const answer = await call(route, somebody({ user }), { method, body: { organizationName: 'New' } });
      assert.deepEqual([answer.status, answer.body.code], [401, 'ACCOUNT_INACTIVE'], route);
    }
  }
});

test('the check for newcomers says so by itself', async () => {
  for (const [user, expected] of [[{}, true], [{ isActive: false }, false], [{ deletedAt: new Date() }, false]]) {
    const { workosUserId } = somebody({ user });
    assert.equal(await isNewcomer(store.db, workosUserId), expected, JSON.stringify(user));
  }
  assert.equal(await isNewcomer(store.db, 'nobody'), false);
});

test('when the records cannot be read nobody gets through', async () => {
  const person = somebody();
  store.db.organization_memberships.findMany = async () => { throw new Error('no answer'); };
  assert.equal((await call('user', person)).status, 503);
});

test('only scope auth takes newcomers, and only where the route says so', async () => {
  const GET = (req, res) => res.status(200).json({ context: req.orgContext, db: req.db });
  for (const scope of [undefined, 'org', 'admin', 'public', 'platform']) assert.throws(() => createHandler({ scope, newcomers: true, GET }), /newcomers/, scope);
  for (const scope of ['org', 'admin', 'auth']) assert.deepEqual(await call(createHandler({ scope, GET }), somebody()), { status: 403, body: REFUSAL }, scope);
  assert.deepEqual(await call(createHandler({ scope: 'auth', newcomers: true, GET }), somebody()), { status: 200, body: { context: null, db: undefined } });
});

const membershipOf = (person) => ({ object: 'organization_membership', id: 'm-new', user_id: person.workosUserId, organization_id: 'own-workos-org', status: 'active', role: { slug: 'admin' } });
const context = (req, res) => res.status(200).json({ context: req.orgContext && req.orgContext.organizationId });
const lookUps = () => asked.filter((what) => what.endsWith('/organization_memberships')).length;

test('a member gets the same as before, and a new membership counts at once, whichever instance finished the onboarding', async () => {
  const route = createHandler({ scope: 'auth', newcomers: true, GET: context });
  const person = somebody();
  assert.deepEqual((await call(route, person)).body, { context: null });
  // The onboarding is done a moment later, on another instance: here only the records say so
  memberships = [membershipOf(person)];
  const { id } = store.tables.user.find((row) => row.workos_user_id === person.workosUserId);
  await store.db.organization_memberships.create({ data: { userId: id, organizationId: 'own-org', workos_membership_id: 'm-new', workos_role: 'admin', status: 'active', updatedAt: new Date() } });
  assert.deepEqual((await call(route, person, { cookies: [chosen('own-org')] })).body, { context: 'own-org' });
  assert.equal((await call(route, person, { cookies: [chosen('foreign-org')] })).status, 403, 'an organization of others');
});

test('without an organization the sign-in service is asked once in thirty seconds, not at every request', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const route = createHandler({ scope: 'auth', newcomers: true, GET: context });
  for (const [who, given, status, elsewhere] of [['new', {}, 200, 403], ['removed', { rows: [['own-org', 'inactive']] }, 401, 401]]) {
    const person = somebody(given);
    for (const row of store.tables.organization_memberships) row.updatedAt = new Date(Date.now() - 60_000);
    for (let i = 0; i < 4; i += 1) assert.equal((await call(route, person)).status, status, who);
    assert.deepEqual([(await call('user/profile', person)).status, (await call('user', person)).status], [elsewhere, status]);
    assert.equal(lookUps(), 1, who);
    t.mock.timers.tick(31_000);
    memberships = [membershipOf(person)]; // made at the service itself, so no record here says so
    assert.deepEqual((await call(route, person, { cookies: [chosen('own-org')] })).body, { context: 'own-org' }, who);
    assert.equal(lookUps(), 2, who);
  }
});

test('a membership of an organization that is deleted doesn\'t bring the question back at every request', async () => {
  const route = createHandler({ scope: 'auth', newcomers: true, GET: context });
  const person = somebody({ rows: [['gone', 'active']], listed: ['w-gone'] });
  store.tables.organizations.push({ id: 'gone', workos_org_id: 'w-gone', title: 'Gone', createdBy: 'ada', updatedby: 'ada', status: 'active', deletedAt: new Date(), info: {} });
  for (let i = 0; i < 4; i += 1) assert.equal((await call(route, person)).status, 403);
  assert.equal(lookUps(), 1);
});

test('an organization that could not be read is not taken for none', async () => {
  const route = createHandler({ scope: 'auth', newcomers: true, GET: context });
  for (const [table, method] of [['organizations', 'findUnique'], ['sub_organizations', 'findMany']]) {
    const person = somebody();
    memberships = [membershipOf(person)];
    const works = store.db[table][method];
    store.db[table][method] = async () => { throw new Error('no answer'); };
    assert.notEqual((await call(route, person, { cookies: [chosen('own-org')] })).status, 200, table);
    store.db[table][method] = works;
    assert.deepEqual((await call(route, person, { cookies: [chosen('own-org')] })).body, { context: 'own-org' }, `${table}: at the next request`);
  }
});
