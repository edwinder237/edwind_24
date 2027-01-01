// Run with: node --test tests/unit/onePersonOff.test.mjs
// An organization's admin switches one person off and on. Who also belongs to another organization keeps
// the account, and only the membership here goes off. The real routes behind the real checks; only the
// sign-in service is a stand-in, which leaves out memberships that are off unless it is asked for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
process.env.PLATFORM_ADMIN_USER_IDS = 'user_BOSS00000000';
let service; // the memberships that the sign-in service knows
let isDown;
let changes;
let accountsRead = [];
let whileAsked = () => {}; // what happens while the sign-in service is changing a membership
globalThis.fetch = async (request, { method = 'GET' } = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/invitations')) return Response.json({ object: 'list', data: [], list_metadata: {} });
  if (/\/users\/[^/]+$/.test(pathname)) {
    accountsRead.push(pathname.split('/').at(-1));
    return Response.json({ object: 'user', id: accountsRead.at(-1), email: 'x@two.test', email_verified: true, last_sign_in_at: '2026-01-02T00:00:00.000Z' });
  }
  const [, id, change] = pathname.match(/\/organization_memberships\/([^/]+)(?:\/(\w+))?$/) ?? [];
  if (id) await whileAsked();
  if (id && isDown === 'changes') return Response.json({ message: 'down' }, { status: 400 });
  if (id) {
    changes.push(change ?? method);
    const one = service.find((membership) => membership.id === id);
    if (!one) return Response.json({ message: 'gone' }, { status: 404 });
    if (method === 'DELETE') { service.splice(service.indexOf(one), 1); return new Response(null, { status: 204 }); }
    const allowed = { deactivate: 'active', reactivate: 'inactive' };
    if (one.status !== allowed[change]) return Response.json({ message: 'not possible' }, { status: 400 });
    one.status = change === 'deactivate' ? 'inactive' : 'active';
    return Response.json(one);
  }
  if (!pathname.endsWith('/organization_memberships')) throw new Error(`no test reaches the network: ${pathname}`);
  const statuses = searchParams.getAll('statuses').flatMap((text) => text.split(','));
  const data = service.filter((one) => one.user_id === searchParams.get('user_id') && [null, one.organization_id].includes(searchParams.get('organization_id')) && (statuses.length ? statuses : ['active']).includes(one.status));
  return Response.json({ object: 'list', data, list_metadata: { after: null } });
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

let store;
useAsSharedClient(() => store);
const { createHandler } = await import('../../src/lib/api/createHandler.js');
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const { default: onePerson } = await import('../../src/pages/api/admin/users/[id]/index.js');
const { default: allPeople } = await import('../../src/pages/api/admin/users/index.js');
const { default: appRole } = await import('../../src/pages/api/admin/users/[id]/app-role.js');
const { default: ownerConsole } = await import('../../src/pages/api/internal/organizations/[id]/users/[userId].js');
const { default: profile } = await import('../../src/pages/api/user/profile.js');
const { default: refetch } = await import('../../src/pages/api/auth/refresh-user.js');
const { default: colleagues } = await import('../../src/pages/api/organization/users.js');

const WORKOS = { ada: 'user_ADA000000000', eve: 'user_EVE000000000', sam: 'user_SAM000000000', boss: 'user_BOSS00000000' };
const [HERE, THERE] = ['own-org', 'foreign-org'];
const row = (name) => store.tables.user.find(({ id }) => id === name);
const statusOf = (name, organizationId = HERE) => store.tables.organization_memberships.find((one) => one.userId === name && one.organizationId === organizationId)?.status;
const atService = (name, organizationId = HERE) => service.find(({ id }) => id === `m-${name}-${organizationId}`)?.status;

/** Ada manages this organization and Eve the other one. Everybody else: the organizations of their memberships, with a role */
async function people(others = { sam: { [HERE]: 'member', [THERE]: 'member' } }, more = {}) {
  const tables = twoOrganizations();
  const all = { ada: { [HERE]: 'admin' }, eve: { [THERE]: 'admin' }, ...others };
  tables.user = Object.keys(all).map((name) => ({
    id: name, workos_user_id: WORKOS[name], email: `${name}@two.test`, username: name, name, firstName: name, lastName: 'S', password: 'x', isActive: true, deletedAt: null,
    sub_organizationId: name === 'eve' ? 1001 + SHIFT : 1001, info: { kept: name }, createdAt: new Date(0), ...more[name]
  }));
  tables.user_role_assignments = [];
  tables.organization_memberships = Object.entries(all).flatMap(([userId, roles]) => Object.entries(roles).map(([organizationId, workos_role]) => (
    { id: `row-${userId}-${organizationId}`, userId, organizationId, workos_membership_id: `m-${userId}-${organizationId}`, workos_role, status: 'active', cached_at: new Date(0), createdAt: new Date(0), updatedAt: new Date(0) })));
  store = createSchemaDb(tables);
  service = tables.organization_memberships.map((one) => ({
    object: 'organization_membership', id: one.workos_membership_id, user_id: WORKOS[one.userId], status: 'active', role: { slug: one.workos_role },
    organization_id: tables.organizations.find(({ id }) => id === one.organizationId).workos_org_id
  }));
  [isDown, changes, whileAsked] = [null, [], () => {}];
  await nothingKept();
}
const nothingKept = () => { for (const id of [HERE, THERE]) invalidateSubscriptionCache(id); return Promise.all(Object.values(WORKOS).map((id) => invalidateClaimsCache(id))); };

async function call(handler, name, { method = 'GET', body = {}, query = {}, selected = name === 'eve' ? THERE : HERE } = {}) {
  const res = makeRes();
  const cookie = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: WORKOS[name], sessionId: 'made-up' })}`, 'csrf-token=made-up', `edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`].join('; ');
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body };
}
const change = (id, body, by = 'ada') => call(onePerson, by, { method: 'PUT', query: { id }, body });
const listed = async (query = {}, by = 'ada') => (await call(allPeople, by, { query })).body.users;
const forMembers = createHandler({ scope: 'org', GET: (req, res) => res.status(200).json({ organization: req.orgContext.organizationId }) });
const worksIn = async (name, selected) => { const { status, body } = await call(forMembers, name, { selected }); return status === 200 && body.organization === selected; };

test('somebody who also belongs to another organization is switched off here only, and at once', async () => {
  await people();
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE)], [true, true], 'and their claims are kept from now on');
  const { status, body } = await change('sam', { isActive: false });
  assert.deepEqual([status, body.user.isActive], [200, false]);
  assert.deepEqual([statusOf('sam'), statusOf('sam', THERE), row('sam').isActive], ['inactive', 'active', true]);
  assert.deepEqual([atService('sam'), atService('sam', THERE), changes], ['inactive', 'active', ['deactivate']]);
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE)], [false, true]);
  // Also once everything is fetched again
  await nothingKept();
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE), statusOf('sam')], [false, true, 'inactive']);
});

test('there is a way back in the same place, with the role they had', async () => {
  await people({ sam: { [HERE]: 'admin', [THERE]: 'member' } });
  await change('sam', { isActive: false });
  const [off] = (await listed()).filter(({ id }) => id === 'sam');
  assert.deepEqual([off.isActive, off.role, off.organizations.length], [false, 'admin', 1]);
  assert.deepEqual([(await listed({ isActive: 'true' })).map(({ id }) => id), (await listed({ isActive: 'false' })).map(({ id }) => id)], [['ada'], ['sam']]);
  assert.equal((await call(onePerson, 'ada', { query: { id: 'sam' } })).body.isActive, false);
  assert.equal(await worksIn('sam', THERE), true, 'their claims are kept again, without this organization');
  const { status, body } = await change('sam', { isActive: true });
  assert.deepEqual([status, body.user.isActive, statusOf('sam'), atService('sam'), changes], [200, true, 'active', 'active', ['deactivate', 'reactivate']]);
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE)], [true, true]);
  const [on] = (await listed({ isActive: 'true' })).filter(({ id }) => id === 'sam');
  assert.deepEqual([on.isActive, on.role], [true, 'admin'], 'still in the list, wherever they work');
});

test('who is switched on has the role that the sign-in service gives at that moment', async (t) => {
  let hours = 0;
  const rowHere = () => store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`);
  const isAdminHere = async () => (await call(createHandler({ scope: 'admin', GET: (req, res) => res.status(200).json({}) }), 'sam')).status === 200;
  for (const [was, there, meanwhile, expected] of [
    ['admin', 'member', null, 'member'], ['member', 'admin', null, 'admin'], ['admin', 'admin', null, 'admin'],
    ['admin', 'admin', 'member', 'member'], // given here while the service was switching them on: that one stays
  ]) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + (hours += 1) * 60 * 60 * 1000 }); // so the database is asked for its time again
    await people({ sam: { [HERE]: was, [THERE]: 'member' } });
    store.clock.ahead = 90 * 1000; // the time that is written is the database's
    await change('sam', { isActive: false });
    service.find(({ id }) => id === `m-sam-${HERE}`).role = { slug: there };
    assert.equal(await worksIn('sam', THERE), true, 'what is remembered from now on is without this organization');
    t.mock.timers.tick(5000);
    if (meanwhile) whileAsked = () => { t.mock.timers.tick(10); Object.assign(rowHere(), { workos_role: meanwhile, cached_at: new Date(Date.now() + store.clock.ahead) }); };
    assert.equal((await change('sam', { isActive: true })).status, 200);
    assert.deepEqual([rowHere().workos_role, rowHere().status, await worksIn('sam', HERE), await isAdminHere()], [expected, 'active', true, expected === 'admin']);
    assert.equal(rowHere().cached_at - Date.now(), store.clock.ahead);
    t.mock.timers.reset();
  }
});

test('who is switched off works in their other organization from now on', async () => {
  for (const [role, place] of [['admin', 1001 + SHIFT], ['member', null]]) {
    await people({ sam: { [HERE]: 'member', [THERE]: role } });
    await change('sam', { isActive: false });
    assert.equal(row('sam').sub_organizationId, place, `${role} there, with two places`);
    assert.deepEqual(row('sam').info, { kept: 'sam', places: { 'm-sam-own-org': 1001 }, ...(place === null && { onboardingComplete: true }) });
  }
  // Working there already, or with nowhere else to work: nothing moves
  await people(undefined, { sam: { sub_organizationId: 1002 + SHIFT } });
  await change('sam', { isActive: false });
  assert.equal(row('sam').sub_organizationId, 1002 + SHIFT);
  await people();
  store.tables.organizations.find(({ id }) => id === THERE).status = 'inactive';
  await change('sam', { isActive: false });
  assert.deepEqual([row('sam').sub_organizationId, row('sam').isActive, statusOf('sam')], [1001, true, 'inactive']);
});

test('who is switched on and works nowhere works here again, when it is clear where', async () => {
  await people();
  await change('sam', { isActive: false });
  await change('sam', { isActive: true });
  assert.deepEqual([row('sam').sub_organizationId, row('sam').info.places], [1001, undefined], 'where they worked before');
  await people(undefined, { sam: { sub_organizationId: null } });
  await change('sam', { isActive: false });
  await change('sam', { isActive: true });
  assert.equal(row('sam').sub_organizationId, null, 'two places here, and nobody said which');
  assert.equal((await change('sam', { isActive: true, sub_organizationId: 1002 })).status, 200);
  assert.equal(row('sam').sub_organizationId, 1002);
  await change('sam', { isActive: false });
  store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id }) => id !== 1002);
  await nothingKept();
  await change('sam', { isActive: true, sub_organizationId: null });
  assert.equal(row('sam').sub_organizationId, 1001, 'the only one');
  // Placed here all the time, and the form says none
  await call(onePerson, 'eve', { method: 'PUT', query: { id: 'sam' }, body: { isActive: false } });
  await change('sam', { isActive: false });
  assert.equal(row('sam').sub_organizationId, 1001);
  await change('sam', { isActive: true, sub_organizationId: null });
  assert.equal(row('sam').sub_organizationId, 1001, 'nobody is left without a place by that');
});

test('switched off everywhere: each organization switches on its own, and nobody loses the account', async () => {
  await people();
  await change('sam', { isActive: false });
  await change('sam', { isActive: false }, 'eve');
  assert.deepEqual([statusOf('sam'), statusOf('sam', THERE), row('sam').isActive], ['inactive', 'inactive', true]);
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE)], [false, false]);
  await change('sam', { isActive: true }, 'eve');
  assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE)], [false, true]);
});

test('somebody who belongs only here is switched off with the account and the membership', async () => {
  for (const other of [{}, { [THERE]: 'member' }]) {
    await people({ sam: { [HERE]: 'member', ...other } });
    if (other[THERE]) store.tables.organizations.find(({ id }) => id === THERE).deletedAt = new Date();
    await change('sam', { isActive: false });
    assert.deepEqual([row('sam').isActive, statusOf('sam'), row('sam').sub_organizationId, changes], [false, 'inactive', 1001, ['deactivate']]);
    assert.equal((await listed()).find(({ id }) => id === 'sam').isActive, false);
    await change('sam', { isActive: true });
    assert.deepEqual([row('sam').isActive, await worksIn('sam', HERE), changes], [true, true, ['deactivate', 'reactivate']]);
  }
});

test('who was switched off here and belongs to another organization by now: that one doesn\'t bring them back here', async () => {
  for (const [role, place] of [['admin', 1001 + SHIFT], ['member', null]]) {
    await people({ sam: { [HERE]: 'member' } });
    await change('sam', { isActive: false });
    // A membership elsewhere, afterwards
    const [mine, theirs] = [store.tables.organization_memberships, service].map((all) => all.find(({ id }) => id === 'row-eve-foreign-org' || id === 'm-eve-foreign-org'));
    store.tables.organization_memberships.push({ ...mine, id: 'row-sam-foreign-org', userId: 'sam', workos_membership_id: 'm-sam-foreign-org', workos_role: role });
    service.push({ ...theirs, id: 'm-sam-foreign-org', user_id: WORKOS.sam, role: { slug: role } });
    await nothingKept();
    assert.equal((await change('sam', { isActive: true }, 'eve')).status, 200);
    assert.deepEqual([row('sam').isActive, statusOf('sam'), statusOf('sam', THERE), atService('sam')], [true, 'inactive', 'active', 'inactive']);
    assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE), row('sam').sub_organizationId], [false, true, place], 'and they work there now');
    assert.equal((await change('sam', { isActive: true })).status, 200);
    assert.deepEqual([await worksIn('sam', HERE), await worksIn('sam', THERE), row('sam').sub_organizationId], [true, true, place ?? 1001], 'somebody without a place finds their own here again');
  }
});

test('switched on elsewhere at the very moment they are switched off here: they work there, not here', async () => {
  await people({ sam: { [HERE]: 'member', [THERE]: 'member' } });
  const real = store.db.$transaction;
  store.db.$transaction = async (...args) => {
    store.db.$transaction = real;
    row('sam').isActive = false;
    store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).status = 'inactive';
    return real(...args);
  };
  store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id }) => id !== 1002 + SHIFT);
  assert.equal((await change('sam', { isActive: true }, 'eve')).status, 200);
  assert.deepEqual([row('sam').isActive, statusOf('sam'), row('sam').sub_organizationId], [true, 'inactive', 1001 + SHIFT]);
});

test('the owner console switches the account on, and the organization the membership', async () => {
  await people({ sam: { [HERE]: 'member' }, boss: { [HERE]: 'member' } });
  await change('sam', { isActive: false });
  await inConsole('sam', true);
  assert.deepEqual([row('sam').isActive, statusOf('sam')], [true, 'inactive']);
  await change('sam', { isActive: true });
  assert.equal(await worksIn('sam', HERE), true);
});

test('somebody whose account is gone at the sign-in service, or who never had one there, can be switched off and on', async () => {
  const { fetch } = globalThis;
  for (const workos_user_id of [WORKOS.sam, null]) {
    await people({ sam: { [HERE]: 'member' } }, { sam: { workos_user_id } });
    globalThis.fetch = async (request, options) => (new URL(String(request?.url ?? request)).searchParams.get('user_id') === WORKOS.sam
      ? Response.json({ message: 'no such user' }, { status: 404 }) : fetch(request, options));
    try {
      assert.equal((await change('sam', { isActive: false })).status, 200);
      assert.deepEqual([row('sam').isActive, statusOf('sam'), changes], [false, 'inactive', []]);
      const { status } = await change('sam', { isActive: true });
      assert.deepEqual([status, row('sam').isActive, statusOf('sam')], workos_user_id ? [409, false, 'inactive'] : [200, true, 'active']);
    } finally {
      globalThis.fetch = fetch;
    }
  }
  // Placed here without a membership on record: there is one at the service all the same
  await people({ sam: { [HERE]: 'member' } });
  store.tables.organization_memberships = store.tables.organization_memberships.filter(({ userId }) => userId !== 'sam');
  await change('sam', { isActive: false });
  assert.deepEqual([row('sam').isActive, atService('sam')], [false, 'inactive']);
  assert.equal((await change('sam', { isActive: true })).status, 200);
  assert.deepEqual([row('sam').isActive, atService('sam')], [true, 'active']);
  // And with none anywhere
  await change('sam', { isActive: false });
  service = service.filter(({ id }) => id !== `m-sam-${HERE}`);
  assert.deepEqual([(await change('sam', { isActive: true })).status, row('sam').isActive], [200, true]);
});

const YOURSELF = 'You can\'t switch yourself off. Ask another admin of your organization.';
const LAST_ADMIN = 'This is the only admin who is on. Make somebody else an admin first.';
const REMOVE = (id, by) => call(onePerson, by, { method: 'DELETE', query: { id } });
const OFF = (id, by) => change(id, { isActive: false, sub_organizationId: 1002 }, by);

test('nobody switches themselves off, and the last admin who is on stays on', async () => {
  for (const off of [OFF, REMOVE]) {
    await people({ sam: { [HERE]: 'admin' } });
    const before = structuredClone([store.tables.user, store.tables.organization_memberships]);
    const own = await off('ada', 'ada');
    assert.deepEqual([own.status, own.body.error], [400, YOURSELF]);
    assert.deepEqual([[store.tables.user, store.tables.organization_memberships], changes], [before, []]);
    assert.equal((await change('ada', { isActive: true, lastName: 'New' })).status, 200, 'the rest of their own form can be saved');

    // Sam got in before, and Ada switched them off meanwhile: nobody is left but Ada
    const real = store.db.$transaction;
    store.db.$transaction = async (...args) => {
      store.db.$transaction = real;
      Object.assign(store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`), { status: 'inactive' });
      return real(...args);
    };
    const last = await off('ada', 'sam');
    assert.deepEqual([last.status, last.body.error, row('ada').isActive, row('ada').sub_organizationId, statusOf('ada'), changes], [409, LAST_ADMIN, true, 1001, 'active', []]);
  }
});

test('who counts as another admin who is on', async () => {
  const last = async (rows, more = {}, prepare = () => {}) => {
    await people({ sam: { [HERE]: 'member' }, boss: rows.boss ?? { [THERE]: 'member' }, ...rows }, more);
    prepare();
    // Asked by a platform admin, who is no admin among the members
    return (await call(onePerson, 'boss', { method: 'DELETE', query: { id: 'ada' }, selected: HERE })).status;
  };
  assert.equal(await last({ boss: { [HERE]: 'admin' } }), 200, 'another admin');
  assert.equal(await last({ boss: { [HERE]: 'Organization Admin' } }), 200, 'by any name of that role');
  const others = { boss: { [HERE]: 'admin' } };
  for (const [what, prepare] of Object.entries({
    'an account that is off': () => { row('sam').isActive = false; },
    'a deleted account': () => { row('sam').deletedAt = new Date(); },
    'a membership that is off': () => { store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).status = 'inactive'; },
    'an admin of another organization': () => { store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).organizationId = THERE; },
    'a member': () => { store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).workos_role = 'member'; }
  })) {
    const off = await last({ sam: { [HERE]: 'admin' }, ...others }, {}, () => {
      prepare();
      const real = store.db.$transaction; // the one who asks is counted out, as somebody who was switched off meanwhile
      store.db.$transaction = async (...args) => { store.db.$transaction = real; Object.assign(store.tables.organization_memberships.find(({ id }) => id === `row-boss-${HERE}`), { status: 'inactive' }); return real(...args); };
    });
    assert.equal(off, 409, what);
  }
  // Who is off already, and who is no admin, can go
  await people({ sam: { [HERE]: 'member' } });
  assert.equal((await REMOVE('sam', 'ada')).status, 200);
  await people({ sam: { [HERE]: 'admin' } }, { sam: { isActive: false } });
  assert.equal((await REMOVE('sam', 'ada')).status, 200);
  // Also when no other admin is on by now
  for (const [role, isActive] of [['member', true], ['admin', false]]) {
    await people({ sam: { [HERE]: role } }, { sam: { isActive } });
    const real = store.db.$transaction;
    store.db.$transaction = async (...args) => { store.db.$transaction = real; row('ada').isActive = false; return real(...args); };
    assert.equal((await REMOVE('sam', 'ada')).status, 200, role);
  }
  // The owner console is free to
  await people({ boss: { [HERE]: 'member' } });
  assert.deepEqual([(await inConsole('ada', false)).status, row('ada').isActive], [200, false]);
});

test('the name of somebody who also belongs to another organization is not changed here', async () => {
  const NAMES = [{ firstName: 'New' }, { lastName: 'New' }, { name: 'New' }];
  await people({ sam: { [HERE]: 'member', [THERE]: 'member' }, own: { [HERE]: 'member' } });
  for (const names of NAMES) {
    const { status, body } = await change('sam', { ...names, isActive: false });
    assert.deepEqual([status, body.error], [409, 'The name of this person can\'t be changed here: they also belong to another organization']);
    assert.equal((await change('own', names)).status, 200);
  }
  assert.deepEqual([row('sam').name, row('sam').firstName, statusOf('sam'), row('own').name, row('own').lastName], ['sam', 'sam', 'active', 'New', 'New']);
  const locked = async () => Object.fromEntries((await listed()).map((one) => [one.id, one.isNameLocked]));
  assert.deepEqual(await locked(), { ada: false, sam: true, own: false });
  // Also when they are off there; not when that organization is deleted
  store.tables.organization_memberships.find(({ id }) => id === `row-sam-${THERE}`).status = 'inactive';
  assert.deepEqual([(await change('sam', { firstName: 'New' })).status, (await locked()).sam], [409, true]);
  store.tables.organizations.find(({ id }) => id === THERE).deletedAt = new Date();
  assert.deepEqual([(await change('sam', { firstName: 'New' })).status, (await locked()).sam], [200, false]);
  // Working there without a membership on record
  await people({ sam: { [HERE]: 'member' } }, { sam: { sub_organizationId: 1001 + SHIFT } });
  assert.deepEqual([(await change('sam', { firstName: 'New' })).status, (await locked()).sam], [409, true]);
});

test('the other way to switch somebody off does the same', async () => {
  await people({ sam: { [HERE]: 'member', [THERE]: 'member' }, boss: { [HERE]: 'member' } });
  const remove = (id) => call(onePerson, 'ada', { method: 'DELETE', query: { id } });
  assert.deepEqual([(await remove('sam')).status, statusOf('sam'), atService('sam'), row('sam').isActive], [200, 'inactive', 'inactive', true]);
  assert.deepEqual([(await remove('boss')).status, (await change('boss', { isActive: false })).status, row('boss').isActive, statusOf('boss')], [403, 403, true, 'active']);
  await people({ sam: { [HERE]: 'member' } });
  assert.deepEqual([(await remove('sam')).status, row('sam').isActive, statusOf('sam'), changes], [200, false, 'inactive', ['deactivate']]);
});

test('when the sign-in service fails nothing changes, and it says so', async () => {
  for (const isActive of [false, true]) {
    await people();
    if (isActive) await change('sam', { isActive: false });
    const now = () => { const { updatedAt, ...sam } = row('sam'); return structuredClone([sam, statusOf('sam'), atService('sam')]); };
    const before = now();
    isDown = 'changes';
    const { status, body } = await change('sam', { isActive });
    assert.deepEqual([status, body.error], [502, 'The sign-in service could not be reached. Nothing was changed, please try again.']);
    assert.deepEqual(now(), before);
    isDown = null;
    assert.equal((await change('sam', { isActive })).status, 200);
    assert.equal(statusOf('sam'), isActive ? 'active' : 'inactive');
  }
});

test('who is switched off is out before the sign-in service answers, and nothing is held while it is asked', async () => {
  for (const other of [{ [THERE]: 'member' }, {}]) {
    await people({ sam: { [HERE]: 'member', ...other } });
    await worksIn('sam', HERE);
    const { $transaction } = store.db;
    let open = 0;
    store.db.$transaction = async (...args) => { open += 1; try { return await $transaction(...args); } finally { open -= 1; } };
    let seen;
    whileAsked = async () => { seen = [open, statusOf('sam'), await worksIn('sam', HERE), statusOf('sam')]; };
    for (const isActive of [false, true]) {
      assert.equal((await change('sam', { isActive })).status, 200);
      assert.deepEqual(seen, [0, 'inactive', false, 'inactive'], `${isActive}: a look-up meanwhile doesn't write what the service still lists`);
    }
    assert.equal(await worksIn('sam', HERE), true);
  }
});

test('the service fails and something was changed meanwhile: that stays, and it says so', async () => {
  const UNFINISHED = 'The sign-in service could not be reached, and this person was changed meanwhile. Please look at the list again.';
  const MEANWHILE = {
    'the owner console switches the account off': async () => { await inConsole('sam', false); },
    'the membership is written': async () => { await store.db.organization_memberships.updateMany({ where: { userId: 'sam', organizationId: HERE }, data: { workos_role: 'admin' } }); },
    'the membership ends': async () => { await store.db.organization_memberships.deleteMany({ where: { userId: 'sam', organizationId: HERE } }); },
    'the organization is switched off': async () => { await store.db.organizations.updateMany({ where: { id: HERE }, data: { status: 'inactive' } }); },
    'the person is deleted': async () => { await store.db.user.updateMany({ where: { id: 'sam' }, data: { deletedAt: new Date() } }); }
  };
  for (const [what, happens] of Object.entries(MEANWHILE)) {
    await people({ sam: { [HERE]: 'member' }, boss: { [HERE]: 'member' } });
    let after;
    const now = () => structuredClone([row('sam'), store.tables.organization_memberships.filter(({ userId }) => userId === 'sam')]);
    whileAsked = async () => { await new Promise((done) => { setTimeout(done, 3); }); await happens(); after = now(); whileAsked = () => {}; };
    isDown = 'changes';
    const { status, body } = await change('sam', { isActive: false });
    assert.deepEqual([status, body.error, row('sam').isActive], [502, UNFINISHED, false], what);
    assert.deepEqual(now(), after, what);
  }
});

test('it stops halfway: nobody works here while the list says off, and later the list shows what is true', async () => {
  for (const other of [{ [THERE]: 'member' }, {}]) {
    await people({ sam: { [HERE]: 'member', ...other } });
    await worksIn('sam', HERE);
    whileAsked = () => new Promise(() => {}); // the server is gone from here on
    change('sam', { isActive: false });
    while (statusOf('sam') === 'active') await new Promise((done) => { setTimeout(done, 1); });
    whileAsked = () => {};
    const isShownOn = async () => (await listed()).find(({ id }) => id === 'sam').isActive;
    assert.deepEqual([await isShownOn(), await worksIn('sam', HERE)], [false, false]);
    Object.assign(store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`), { updatedAt: new Date(Date.now() - 61_000) });
    await nothingKept();
    const works = await worksIn('sam', HERE);
    assert.deepEqual([works, await isShownOn()], other[THERE] ? [true, true] : [false, false], 'an account that is off stays off');
  }
});

/** As the real database: every step takes a moment, and who writes a row waits until the transaction that wrote it before has ended */
function takingTurns(db) {
  const holders = new Map();
  return async (work) => {
    let end;
    const ended = new Promise((resolve) => { end = resolve; });
    const mine = [];
    const tx = new Proxy(db, { get: (client, table) => (typeof client[table] !== 'object' ? client[table] : new Proxy(client[table], {
      get: (methods, method) => async (args) => {
        const key = `${table} ${args?.where?.id}`;
        if (/^update/.test(method) && args.where.id && !mine.includes(key)) {
          while (holders.has(key)) await holders.get(key);
          holders.set(key, ended);
          mine.push(key);
        }
        await new Promise((done) => { setTimeout(done, 5); });
        return methods[method](args);
      }
    })) });
    try { return await work(tx); } finally { for (const key of mine) holders.delete(key); end(); }
  };
}

test('two admins switch each other off at the same moment: one of them stays', async () => {
  for (const off of [(id, by) => change(id, { isActive: false }, by), (id, by) => call(onePerson, by, { method: 'DELETE', query: { id } })]) {
    await people({ sam: { [HERE]: 'admin' } });
    await Promise.all([worksIn('ada', HERE), worksIn('sam', HERE)]);
    store.db.$transaction = takingTurns(store.db);
    const answers = await Promise.all([off('sam', 'ada'), off('ada', 'sam')]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    assert.deepEqual([statusOf('ada'), statusOf('sam')].sort(), ['active', 'inactive']);
  }
});

test('switching off, and undoing it: the organization is held before anything is read, so that two admins take turns', async () => {
  const hold = ['organizations.updateMany', { where: { id: HERE }, data: { id: HERE } }];
  for (const off of [OFF, REMOVE]) {
    for (const down of [false, true]) {
      await people({ sam: { [HERE]: 'admin' } });
      const transactions = stepsOfTransactions(store.db);
      isDown = down ? 'changes' : null;
      assert.equal((await off('sam', 'ada')).status === 200, !down);
      const changing = transactions.filter((steps) => steps.some(([what]) => what === 'organization_memberships.updateMany'));
      assert.deepEqual(changing.map(([first]) => first), down ? [hold, hold] : [hold]);
      assert.equal(statusOf('sam'), down ? 'active' : 'inactive');
    }
  }
});

test('a membership that ended at the sign-in service is not brought back, and one not accepted yet is taken back', async () => {
  await people();
  await change('sam', { isActive: false });
  service = service.filter(({ id }) => id !== `m-sam-${HERE}`);
  const { status, body } = await change('sam', { isActive: true });
  assert.deepEqual([status, statusOf('sam')], [409, 'inactive']);
  assert.match(body.error, /has ended at the sign-in service/);
  assert.equal((await change('sam', { isActive: false })).status, 200, 'off already');

  // On there already, for example because our record couldn't be written: only the record is left to do
  await people();
  store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).status = 'inactive';
  assert.deepEqual([(await change('sam', { isActive: true })).status, statusOf('sam'), changes], [200, 'active', []]);
  // A new invitation there that isn't accepted yet is nothing to switch on
  store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`).status = 'inactive';
  service.find(({ id }) => id === `m-sam-${HERE}`).status = 'pending';
  assert.deepEqual([(await change('sam', { isActive: true })).status, statusOf('sam')], [409, 'inactive']);

  await people();
  service.find(({ id }) => id === `m-sam-${HERE}`).status = 'pending';
  await change('sam', { isActive: false });
  assert.deepEqual([atService('sam'), statusOf('sam'), changes], [undefined, 'inactive', ['DELETE']]);
  await change('sam', { isActive: false });
  assert.deepEqual(changes, ['DELETE'], 'saving the form again does nothing there');
});

test('the form of somebody who works in another organization changes neither where they work nor that they are on', async () => {
  await people(undefined, { sam: { sub_organizationId: 1001 + SHIFT } });
  const [sam] = (await listed()).filter(({ id }) => id === 'sam');
  assert.deepEqual([sam.sub_organization, sam.isPlacedElsewhere], [null, true]);
  const one = (await call(onePerson, 'ada', { query: { id: 'sam' } })).body;
  assert.deepEqual([one.sub_organization, one.sub_organizationId, one.isActive], [null, null, true]);
  const saved = await change('sam', { isActive: true, sub_organizationId: null });
  assert.deepEqual([saved.status, saved.body.user.sub_organization, row('sam').sub_organizationId, changes], [200, null, 1001 + SHIFT, []]);
  assert.deepEqual([(await change('sam', { sub_organizationId: 1001 })).status, row('sam').sub_organizationId], [409, 1001 + SHIFT]);
  assert.equal((await call(appRole, 'ada', { method: 'PUT', query: { id: 'sam' }, body: { roleId: 1 } })).status, 200, 'their role here can be set');
  assert.doesNotMatch(JSON.stringify([sam, one, saved.body]), /foreign/i, 'where else they belong is not told');
  // Their account is one for all: "last active" would tell when they were at work in the other organization, so it isn't asked
  accountsRead = [];
  assert.deepEqual((await listed()).map((one) => [one.id, one.lastActiveAt]).sort(), [['ada', '2026-01-02T00:00:00.000Z'], ['sam', null]]);
  assert.deepEqual(accountsRead, [WORKOS.ada]);
  assert.deepEqual([sam.isLinked, sam.workos_user_id, sam.lastActiveAt, one.isLinked, one.workos_user_id], [true, null, null, true, null], 'nor their account, nor when they were active there');
});

test('the last sign-in of somebody who also belongs to another organization is not asked, wherever they work', async () => {
  await people({ sam: { [HERE]: 'member', [THERE]: 'member' }, boss: { [HERE]: 'member' } });
  accountsRead = [];
  const seen = Object.fromEntries((await listed()).map((one) => [one.id, one.lastActiveAt]));
  assert.deepEqual([seen, accountsRead.sort()], [{ ada: '2026-01-02T00:00:00.000Z', boss: '2026-01-02T00:00:00.000Z', sam: null }, [WORKOS.ada, WORKOS.boss]]);
  // Their role still comes from the service when there is none on record
  store.tables.organization_memberships = store.tables.organization_memberships.filter(({ id }) => id !== `row-sam-${HERE}`);
  service.find(({ id }) => id === `m-sam-${HERE}`).role = { slug: 'admin' };
  assert.equal((await listed()).find(({ id }) => id === 'sam').role, 'admin');
});

test('an organization changes only its own people, and only with yes or no', async () => {
  await people({ sam: { [THERE]: 'member' } }, { sam: { sub_organizationId: 1001 + SHIFT } });
  assert.deepEqual([(await change('sam', { isActive: false })).status, (await call(onePerson, 'ada', { method: 'DELETE', query: { id: 'sam' } })).status, (await call(onePerson, 'ada', { query: { id: 'sam' } })).status], [404, 404, 404]);
  assert.equal((await call(appRole, 'ada', { method: 'PUT', query: { id: 'sam' }, body: { roleId: 1 } })).status, 404);
  assert.deepEqual((await listed()).map(({ id }) => id), ['ada']);
  assert.deepEqual([(await change('sam', { isActive: 'false' }, 'eve')).status, row('sam').isActive, changes], [400, true, []]);
});

const OFF_BY_EDWIND = 'This account was switched off by EDWIND. Please contact support.';
const inConsole = (id, isActive) => call(ownerConsole, 'boss', { method: 'PUT', query: { id: HERE, userId: id }, body: { isActive } });

test('an account that the owner console switched off is switched on again only there', async () => {
  for (const elsewhere of [{}, { [THERE]: 'member' }]) {
    await people({ sam: { [HERE]: 'member', ...elsewhere }, boss: { [HERE]: 'member' } });
    assert.equal(await worksIn('sam', HERE), true);
    assert.equal((await inConsole('sam', false)).status, 200);
    const { info } = row('sam');
    assert.deepEqual([row('sam').isActive, info.switchedOffBy, info.kept, statusOf('sam')], [false, 'platform', 'sam', 'active']);
    const [sam] = (await listed()).filter(({ id }) => id === 'sam');
    assert.deepEqual([sam.isActive, sam.isOffByPlatform], [false, true]);

    const shownToThem = (await call(onePerson, 'ada', { query: { id: 'sam' } })).body.info;
    assert.deepEqual([shownToThem.kept, 'switchedOffBy' in shownToThem], ['sam', false]);

    const refused = await change('sam', { isActive: true, sub_organizationId: 1002 });
    assert.deepEqual([refused.status, refused.body.error, row('sam').sub_organizationId, changes], [403, OFF_BY_EDWIND, 1001, []]);
    assert.equal((await change('sam', { isActive: false, sub_organizationId: 1002 })).status, 200, 'the rest of the form can be saved');
    // Nor does fetching everything again, or switching them off here as well
    await nothingKept();
    await call(refetch, 'sam', { method: 'POST' });
    assert.equal(await worksIn('sam', HERE), false);
    await call(onePerson, 'ada', { method: 'DELETE', query: { id: 'sam' } });
    assert.deepEqual([(await change('sam', { isActive: true })).status, row('sam').isActive, row('sam').info.switchedOffBy], [403, false, 'platform']);
    assert.ok(!changes.includes('reactivate'), 'the sign-in service is not asked either');

    assert.equal((await inConsole('sam', true)).status, 200);
    assert.deepEqual([row('sam').isActive, 'switchedOffBy' in row('sam').info, 'switchedOffAt' in row('sam').info, row('sam').info.kept], [true, false, false, 'sam']);
    await change('sam', { isActive: true });
    assert.equal(await worksIn('sam', HERE), true);
  }
});

test('switched off without the note, by an organization or before there was one: as before', async () => {
  await people({ sam: { [HERE]: 'member' }, boss: { [HERE]: 'member' } }, { sam: { isActive: false } });
  assert.equal((await listed()).find(({ id }) => id === 'sam').isOffByPlatform, false);
  assert.deepEqual([(await change('sam', { isActive: true })).status, row('sam').isActive], [200, true]);
  // A note that was left behind on somebody who is on, and one of before their first sign-in, stop nothing
  row('sam').info = { switchedOffBy: 'platform' };
  assert.equal((await change('sam', { isActive: true })).status, 200);
  Object.assign(row('sam'), { isActive: false, sub_organizationId: null, info: { switchedOffAt: 'then' } });
  store.tables.organization_memberships.find(({ userId }) => userId === 'sam').status = service.find(({ user_id: id }) => id === WORKOS.sam).status = 'inactive';
  assert.deepEqual([(await change('sam', { isActive: true })).status, row('sam').info], [200, { onboardingComplete: true }]);
});

test('"off" in the owner console counts, also for somebody whose organization had switched them off', async () => {
  await people({ sam: { [HERE]: 'member' }, boss: { [HERE]: 'member' } });
  await change('sam', { isActive: false });
  assert.deepEqual([row('sam').isActive, row('sam').info.switchedOffBy], [false, undefined]);
  await inConsole('sam', false);
  const { switchedOffAt, ...info } = row('sam').info;
  assert.deepEqual([Boolean(switchedOffAt), info], [true, { kept: 'sam', switchedOffBy: 'platform' }]);
  assert.deepEqual([(await change('sam', { isActive: true })).status, row('sam').isActive], [403, false]);
  // Saved once more, as with a new name: the first note stays
  row('sam').info.switchedOffAt = 'then';
  await inConsole('sam', false);
  assert.equal(row('sam').info.switchedOffAt, 'then');
  await inConsole('sam', true);
  assert.deepEqual([row('sam').isActive, row('sam').info], [true, { kept: 'sam' }]);
});

test('the owner console changes somebody who is deleted at that moment: they are not found', async () => {
  await people({ sam: { [HERE]: 'member' }, boss: { [HERE]: 'member' } });
  const real = store.db.$transaction;
  let sam;
  for (const isActive of [undefined, true, false]) {
    store.db.$transaction = (work, options) => { [sam] = store.tables.user.splice(store.tables.user.indexOf(row('sam')), 1); return real(work, options); };
    const { status, body } = await inConsole('sam', isActive);
    store.db.$transaction = real;
    assert.deepEqual([status, body.error], [404, 'User not found'], String(isActive));
    store.tables.user.push(sam);
  }
});

test('switched off by the owner console at the very same moment: that counts', async () => {
  const off = () => Object.assign(row('sam'), { isActive: false, info: { ...row('sam').info, switchedOffAt: 'now', switchedOffBy: 'platform' } });
  /** The console is first, just before the first write of the other request */
  const meanwhile = (method) => { const real = store.db.user[method]; store.db.user[method] = async (...args) => { off(); store.db.user[method] = real; return real(...args); }; };
  await people({ sam: { [HERE]: 'member' } }, { sam: { isActive: false } });
  meanwhile('updateMany');
  const { status, body } = await change('sam', { isActive: true });
  assert.deepEqual([status, body.error, row('sam').isActive], [403, OFF_BY_EDWIND, false]);
  // Their own profile, saved at that moment, doesn't take the note away
  await people({ sam: { [HERE]: 'member' } });
  meanwhile('updateMany');
  await call(profile, 'sam', { method: 'PUT', body: { bio: 'new' } });
  assert.deepEqual([row('sam').isActive, row('sam').info.switchedOffBy, row('sam').info.bio], [false, 'platform', 'new']);
});

test('the list to pick colleagues from leaves out who is switched off here', async () => {
  await people(undefined, { ada: { sub_organizationId: 1001 } });
  const names = async (by) => (await call(colleagues, by)).body.users.map(({ id }) => id).sort();
  assert.deepEqual(await names('ada'), ['ada', 'sam']);
  await change('sam', { isActive: false });
  assert.deepEqual(await names('ada'), ['ada']);
});
