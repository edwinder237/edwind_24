// Run with: node --test tests/unit/organizationOff.test.mjs
// An organization that is switched off or deleted: nobody works in it, also not somebody who is switched
// on themselves and whose session was open. Who has another one goes on with that. The real routes behind
// the real checks; only the sign-in service is a stand-in, which knows the memberships a test gives it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const ADMIN = 'user_PLATFORMADMIN';
process.env.PLATFORM_ADMIN_USER_IDS = ADMIN;
let memberships;
globalThis.fetch = async (request) => {
  const { pathname } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/organization_memberships')) return Response.json({ object: 'list', data: memberships, list_metadata: {} });
  const id = pathname.match(/^\/user_management\/users\/(.+)$/)?.[1];
  if (id) return Response.json({ object: 'user', id, email: 'sam@two.test', email_verified: true, first_name: 'Sam', last_name: 'S' });
  if (pathname.startsWith('/organizations/')) return new Response(null, { status: 204 });
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

let store;
useAsSharedClient(() => store);
const { createHandler } = await import('../../src/lib/api/createHandler.js');
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { getVerifiedUserId, SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { signedInProps } = await import('../../src/lib/auth/signedInProps.js');
const { decrypt, encrypt } = await import('../../src/lib/crypto/index.js');

const REFUSED = [401, 'ORGANIZATION_INACTIVE'];
const OFF = { 'switched off': { status: 'inactive' }, deleted: { deletedAt: new Date() } };
const organization = (id) => store.tables.organizations.find((row) => row.id === id);

/** An admin of these organizations, who is switched on. The first one is the one selected */
async function somebody(ids = ['own-org'], id = 'user_SAM') {
  const tables = twoOrganizations();
  tables.user.push({ id: 'sam', workos_user_id: id, email: 'sam@two.test', username: 'sam', name: 'Sam S', firstName: 'Sam', lastName: 'S', password: 'x', isActive: true, deletedAt: null, sub_organizationId: 1001, info: { onboardingComplete: true }, updatedAt: new Date(0) });
  store = createSchemaDb(tables);
  // As the shared client does: a deleted record is found only when asked for
  for (const table of ['user', 'organizations']) {
    for (const method of ['findUnique', 'findFirst', 'findMany', 'count']) {
      const find = store.db[table][method];
      store.db[table][method] = (args = {}) => (method === 'findUnique' ? store.db[table].findFirst({ ...args, where: { deletedAt: null, ...args.where } }) : find({ ...args, where: { deletedAt: null, ...args.where } }));
    }
  }
  memberships = ids.map((one) => ({ object: 'organization_membership', id: `m-${one}`, user_id: id, organization_id: organization(one).workos_org_id, status: 'active', role: { slug: 'admin' } }));
  await invalidateClaimsCache(id);
  return { id, selected: ids[0] };
}

const headersOf = ({ id, selected }) => ({ cookie: [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: id, sessionId: 'made-up' })}`, 'csrf-token=made-up', ...(selected ? [`edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`] : [])].join('; '), 'x-csrf-token': 'made-up' });
async function call(route, person, { method = 'GET', body = {}, query = {} } = {}) {
  const handler = typeof route === 'function' ? route : (await import(`../../src/pages/api/${route}.js`)).default;
  const res = makeRes();
  res.redirect = (status, to) => { res.statusCode = status; res.body = to; };
  await handler({ method, url: '/', query, body, headers: headersOf(person) }, res);
  const set = [res.getHeader?.('Set-Cookie') ?? []].flat();
  const chosen = set.map((one) => one.match(/^edwind_current_org=([^;]+)/)?.[1]).find(Boolean);
  return { status: res.statusCode, body: res.body, answer: [res.statusCode, res.body?.code], isSignedOut: set.some((one) => one.startsWith(`${SESSION_COOKIE_NAME}=;`)), selected: chosen && decrypt(decodeURIComponent(chosen)).organizationId };
}

const GET = (req, res) => res.status(200).json({ in: req.orgContext && req.orgContext.organizationId });
const SCOPES = {
  org: createHandler({ GET }),
  'org, whatever the subscription': createHandler({ skipSubscriptionCheck: true, GET }),
  admin: createHandler({ scope: 'admin', GET }),
  'admin, whatever the subscription': createHandler({ scope: 'admin', skipSubscriptionCheck: true, GET }),
  auth: createHandler({ scope: 'auth', GET }),
  'auth, newcomers too': createHandler({ scope: 'auth', newcomers: true, GET }),
};
const switching = createHandler({ scope: 'auth', switching: true, GET });

for (const [scope, route] of Object.entries(SCOPES)) {
  test(`scope ${scope}: refused from the moment the organization is off, and signed out`, async () => {
    for (const [how, change] of Object.entries(OFF)) {
      const person = await somebody();
      for (const status of [undefined, null, 'active']) {
        organization('own-org').status = status;
        assert.deepEqual([(await call(route, person)).status, (await call(route, person)).body.in], [200, 'own-org'], String(status));
      }
      Object.assign(organization('own-org'), change);
      const { answer, body, isSignedOut } = await call(route, person);
      assert.deepEqual([answer, isSignedOut], [REFUSED, true], how);
      assert.equal(body.error, 'Your organization has been deactivated');
    }
  });

  test(`scope ${scope}: somebody with another organization is refused too, but stays signed in`, async () => {
    const person = await somebody(['own-org', 'foreign-org']);
    organization('own-org').status = 'inactive';
    const { answer, isSignedOut } = await call(route, person);
    assert.deepEqual([answer, isSignedOut], [REFUSED, false]);
    assert.deepEqual((await call(route, { ...person, selected: 'foreign-org' })).body, { in: 'foreign-org' });
  });
}

test('leaving the selection out doesn\'t help', async () => {
  const person = { ...await somebody(), selected: null };
  assert.deepEqual((await call(SCOPES.auth, person)).body, { in: null }, 'nothing selected, and the organization is on');
  for (const change of Object.values(OFF)) {
    Object.assign(organization('own-org'), change);
    for (const route of [SCOPES.auth, SCOPES['auth, newcomers too'], switching]) assert.deepEqual((await call(route, person)).answer, REFUSED);
    for (const route of [SCOPES.org, SCOPES.admin]) assert.equal((await call(route, person)).status, 401);
  }
});

test('a public route goes on, and signing out works', async () => {
  for (const change of Object.values(OFF)) {
    const person = await somebody();
    await call(SCOPES.org, person); // the memberships are remembered from before
    Object.assign(organization('own-org'), change);
    assert.deepEqual((await call(createHandler({ scope: 'public', GET: (req, res) => res.status(200).json({ in: req.orgContext, db: req.db }) }), person)).body, { in: undefined, db: undefined });
    const { status, isSignedOut } = await call('auth/logout', person);
    assert.deepEqual([status, isSignedOut], [302, true]);
  }
});

test('a platform admin isn\'t shut out', async () => {
  const person = await somebody(['own-org'], ADMIN);
  organization('own-org').status = 'inactive';
  for (const [scope, route] of Object.entries(SCOPES)) assert.deepEqual((await call(route, person)).body, { in: 'own-org' }, scope);
  assert.deepEqual((await call(SCOPES.auth, { ...person, selected: null })).body, { in: null });
  const { status, body } = await call('user', person);
  assert.deepEqual([status, body.organizationId, body.isPlatformAdmin], [200, 'own-org', true]);
});

test('the real routes: the own details, the profile, the calendars and the projects', async () => {
  const person = await somebody();
  assert.equal((await call('user', person)).status, 200);
  organization('own-org').status = 'inactive';
  for (const [route, method = 'GET'] of [['user'], ['user/profile'], ['calendar-integrations/index'], ['calendar-integrations/sync', 'POST'], ['onboarding/complete', 'POST'], ['projects/fetchParticipantsDetails', 'POST'], ['organization/get-organization']]) {
    assert.deepEqual((await call(route, person, { method, body: { projectId: 1301 } })).answer, REFUSED, route);
  }
});

test('the own details: on with another organization that is on', async () => {
  const person = await somebody(['own-org', 'foreign-org']);
  const before = await call('user', person);
  assert.deepEqual([before.body.organizationId, before.selected], ['own-org', undefined], 'nothing is selected anew as long as it is on');
  organization('own-org').status = 'inactive';
  for (const selected of ['own-org', null]) {
    const { status, body, selected: now, isSignedOut } = await call('user', { ...person, selected });
    assert.deepEqual([status, body.organizationId, now, isSignedOut], [200, 'foreign-org', 'foreign-org', false]);
    assert.deepEqual((await call(SCOPES.org, { ...person, selected: now })).body, { in: 'foreign-org' });
  }
});

test('the routes that select an organization: open to who has another one, closed for one that is off', async () => {
  for (const change of Object.values(OFF)) {
    const person = await somebody(['own-org', 'foreign-org']);
    await call(SCOPES.org, person); // the memberships are remembered from before
    Object.assign(organization('own-org'), change);
    assert.deepEqual((await call(switching, person)).body, { in: null });
    assert.deepEqual((await call('organization/list-parent-organizations', person)).body.organizations.map(({ id }) => id), ['foreign-org']);
    assert.deepEqual((await call('organization/list-organizations', person)).body.subOrganizations.map(({ id }) => id).sort(), [1001 + SHIFT, 1002 + SHIFT]);
    const first = await call('organization/initialize-session', person, { method: 'POST' });
    assert.deepEqual([first.status, first.selected], [200, 'foreign-org']);
    const people = structuredClone(store.tables.user);
    for (const selected of ['own-org', 'foreign-org']) {
      for (const [route, body] of [['organization/switch-parent-organization', { organizationId: 'own-org' }], ['organization/switch-organization', { subOrganizationId: 1002 }]]) {
        const { status, selected: now, isSignedOut } = await call(route, { ...person, selected }, { method: 'POST', body });
        assert.ok(status === 403 || status === 400, `${route}: ${status}`);
        assert.deepEqual([now, isSignedOut, store.tables.user], [undefined, false, people], route);
      }
    }
    const there = await call('organization/switch-parent-organization', person, { method: 'POST', body: { organizationId: 'foreign-org' } });
    assert.deepEqual([there.status, there.selected], [200, 'foreign-org']);
  }
});

test('switching away also works from an organization the person was removed from', async () => {
  const person = { ...await somebody(['foreign-org']), selected: 'own-org' };
  assert.deepEqual([(await call(SCOPES.auth, person)).answer, (await call(switching, person)).body], [[403, 'ORGANIZATION_ACCESS_DENIED'], { in: null }]);
});

test('only the routes that select an organization, and the own details, are open for switching', () => {
  const pages = new URL('../../src/pages/api/', import.meta.url);
  const found = globSync('**/*.js', { cwd: pages }).filter((file) => /switching:/.test(readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), pages), 'utf8')));
  assert.deepEqual(found.sort(), ['auth/in-use.js', 'organization/initialize-session.js', 'organization/list-organizations.js', 'organization/list-parent-organizations.js', 'organization/switch-organization.js', 'organization/switch-parent-organization.js', 'user.js']);
  for (const scope of [undefined, 'org', 'admin', 'public', 'platform']) assert.throws(() => createHandler({ scope, switching: true, GET }), /switching/, scope);
});

/** Two ways a record can be gone: marked as deleted, as the app does it, or really taken out */
const GONE = {
  'marked as deleted': (person) => Object.assign(person, { deletedAt: new Date(), isActive: false }),
  'taken out': (person) => store.tables.user.splice(store.tables.user.indexOf(person), 1),
};
const sam = () => store.tables.user.find(({ id }) => id === 'sam');

for (const [scope, route] of Object.entries({ ...SCOPES, 'auth, switching too': switching })) {
  test(`scope ${scope}: somebody whose record is deleted is refused from that moment, and signed out`, async () => {
    for (const [how, remove] of Object.entries(GONE)) {
      const person = await somebody();
      assert.equal((await call(route, person)).status, 200, 'and their memberships are remembered');
      remove(sam());
      for (const selected of ['own-org', null]) {
        const { answer, isSignedOut } = await call(route, { ...person, selected });
        assert.deepEqual([answer, isSignedOut], [[401, 'ACCOUNT_INACTIVE'], true], how);
      }
    }
  });
}

test('a public route goes on for a deleted person as for a visitor, and signing out works', async () => {
  const seen = createHandler({ scope: 'public', GET: (req, res) => res.status(200).json({ who: [req.auth, getVerifiedUserId(req), req.cookies.workos_user_id, req.cookies[SESSION_COOKIE_NAME]], kept: req.cookies['csrf-token'], header: req.headers.cookie }) });
  for (const [how, remove] of Object.entries(GONE)) {
    const person = await somebody();
    const { body: { who } } = await call(seen, person);
    assert.deepEqual([who[0].userId, ...who.slice(1, 3)], Array(3).fill(person.id));
    const { body: { user } } = await call('auth/refresh-user', person, { method: 'POST' });
    assert.equal(user.id, person.id);
    remove(sam());
    const { status, body, isSignedOut } = await call(seen, person);
    assert.deepEqual([status, body.who, body.kept, isSignedOut], [200, [null, null, undefined, undefined], 'made-up', true], how);
    assert.ok(!body.header.includes(person.id) && !body.header.includes(SESSION_COOKIE_NAME), 'nor in the header');
    for (const route of ['auth/refresh-user', 'feedback/index']) assert.equal((await call(route, person, { method: 'POST', body: { type: 'bug', message: 'Long enough to be sent' } })).status, 401, route);
    const out = await call('auth/logout', person);
    assert.deepEqual([out.status, new URL(out.body).searchParams.get('session_id'), out.isSignedOut], [302, 'made-up', true], 'also at the sign-in service');
  }
});

test('deleted in the console: the open session ends, also when it was their organization', async () => {
  const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
  getStripe().customers.search = async () => ({ data: [] }); // nothing to end there
  for (const [route, query] of [['internal/organizations/[id]/users/[userId]', { id: 'own-org', userId: 'sam' }], ['internal/organizations/[id]/index', { id: 'own-org' }]]) {
    const person = await somebody();
    store.tables.subscriptions = [];
    store.tables.user.push({ ...sam(), id: 'boss', workos_user_id: ADMIN, email: 'boss@two.test', username: 'boss' });
    store.tables.organization_memberships = [{ id: 'm-sam', userId: 'sam', organizationId: 'own-org', workos_membership_id: 'm-own-org', workos_role: 'admin', status: 'active' }];
    assert.equal((await call(SCOPES.admin, person)).status, 200);
    const { status, body } = await call(route, { id: ADMIN }, { method: 'DELETE', query, body: { confirmTitle: organization('own-org').title } });
    assert.equal(status, 200, JSON.stringify(body));
    for (const [scope, one] of Object.entries(SCOPES)) assert.deepEqual((await call(one, person)).answer, [401, 'ACCOUNT_INACTIVE'], `${route}, ${scope}`);
  }
});

test('a page gets values from the server only for somebody who may work here', async () => {
  const open = async (headers) => {
    const cookies = [];
    const answer = await signedInProps(() => ({ value: 'from the server' }))({ req: { headers }, res: { getHeader() {}, setHeader: (...one) => cookies.push(one) } });
    return answer.props.value ?? null;
  };
  const person = await somebody();
  assert.equal(await open(headersOf(person)), 'from the server');
  for (const cookie of [undefined, `${SESSION_COOKIE_NAME}=made.up`, 'workos_user_id=user_SAM']) assert.equal(await open(cookie ? { cookie } : {}), null, 'no session, one that is not ours, an older name only');
  assert.equal(await open(headersOf({ ...person, selected: null })), null, 'no organization');
  assert.equal(await open(headersOf({ ...person, selected: 'foreign-org' })), null, 'one of others');
  organization('own-org').status = 'inactive';
  assert.equal(await open(headersOf(person)), null, 'the organization is off');
  organization('own-org').status = 'active';
  assert.equal(await open(headersOf(person)), 'from the server');
  sam().isActive = false;
  assert.equal(await open(headersOf(person)), null, 'the person is switched off');
  Object.assign(sam(), { isActive: true, deletedAt: new Date() });
  assert.equal(await open(headersOf(person)), null, 'the person is deleted');
});

test('when the records can\'t be read nobody is told that they were deleted', async () => {
  const person = await somebody();
  store.db.user.findUnique = async () => { throw new Error('no answer'); };
  for (const route of [SCOPES.org, SCOPES['auth, newcomers too'], createHandler({ scope: 'public', GET })]) {
    const { status, isSignedOut } = await call(route, person);
    assert.deepEqual([status, isSignedOut], [503, false]);
  }
});

test('when the records can\'t be read nobody is told that their organization is off', async () => {
  const person = { ...await somebody(), selected: null };
  await call(SCOPES.auth, person);
  store.db.organizations.findMany = async () => { throw new Error('no answer'); };
  const { status, isSignedOut } = await call(SCOPES.auth, person);
  assert.deepEqual([status, isSignedOut], [503, false]);
});
