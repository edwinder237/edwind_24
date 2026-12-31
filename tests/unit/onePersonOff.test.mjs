// Run with: node --test tests/unit/onePersonOff.test.mjs
// An organization's admin switches one person off and on. Who also belongs to another organization keeps
// the account, and only the membership here goes off. The real routes behind the real checks; only the
// sign-in service is a stand-in, which leaves out memberships that are off unless it is asked for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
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
globalThis.fetch = async (request, { method = 'GET' } = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/invitations')) return Response.json({ object: 'list', data: [], list_metadata: {} });
  if (/\/users\/[^/]+$/.test(pathname)) return Response.json({ object: 'user', id: pathname.split('/').at(-1), email: 'x@two.test', email_verified: true });
  const [, id, change] = pathname.match(/\/organization_memberships\/([^/]+)(?:\/(\w+))?$/) ?? [];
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
    { id: `row-${userId}-${organizationId}`, userId, organizationId, workos_membership_id: `m-${userId}-${organizationId}`, workos_role, status: 'active', createdAt: new Date(0), updatedAt: new Date(0) })));
  store = createSchemaDb(tables);
  service = tables.organization_memberships.map((one) => ({
    object: 'organization_membership', id: one.workos_membership_id, user_id: WORKOS[one.userId], status: 'active', role: { slug: one.workos_role },
    organization_id: tables.organizations.find(({ id }) => id === one.organizationId).workos_org_id
  }));
  [isDown, changes] = [null, []];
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

test('who is switched off works in their other organization from now on', async () => {
  for (const [role, place] of [['admin', 1001 + SHIFT], ['member', null]]) {
    await people({ sam: { [HERE]: 'member', [THERE]: role } });
    await change('sam', { isActive: false });
    assert.equal(row('sam').sub_organizationId, place, `${role} there, with two places`);
    assert.deepEqual(row('sam').info, { kept: 'sam', ...(place === null && { onboardingComplete: true }) });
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

test('somebody who belongs only here is switched off with the account, as before', async () => {
  for (const other of [{}, { [THERE]: 'member' }]) {
    await people({ sam: { [HERE]: 'member', ...other } });
    if (other[THERE]) store.tables.organizations.find(({ id }) => id === THERE).deletedAt = new Date();
    await change('sam', { isActive: false });
    assert.deepEqual([row('sam').isActive, statusOf('sam'), row('sam').sub_organizationId, changes], [false, 'active', 1001, []]);
    assert.equal((await listed()).find(({ id }) => id === 'sam').isActive, false);
    await change('sam', { isActive: true });
    assert.deepEqual([row('sam').isActive, await worksIn('sam', HERE), changes], [true, true, []]);
  }
});

test('the other way to switch somebody off does the same', async () => {
  await people({ sam: { [HERE]: 'member', [THERE]: 'member' }, boss: { [HERE]: 'member' } });
  const remove = (id) => call(onePerson, 'ada', { method: 'DELETE', query: { id } });
  assert.deepEqual([(await remove('sam')).status, statusOf('sam'), atService('sam'), row('sam').isActive], [200, 'inactive', 'inactive', true]);
  assert.deepEqual([(await remove('boss')).status, (await change('boss', { isActive: false })).status, row('boss').isActive, statusOf('boss')], [403, 403, true, 'active']);
  await people({ sam: { [HERE]: 'member' } });
  assert.deepEqual([(await remove('sam')).status, row('sam').isActive, changes], [200, false, []]);
});

test('when the sign-in service fails nothing changes, and it says so', async () => {
  for (const isActive of [false, true]) {
    await people();
    if (isActive) await change('sam', { isActive: false });
    const before = structuredClone([row('sam'), statusOf('sam'), atService('sam')]);
    isDown = 'changes';
    const { status, body } = await change('sam', { isActive, firstName: 'New' });
    assert.deepEqual([status, body.error], [502, 'The sign-in service could not be reached. Nothing was changed, please try again.']);
    assert.deepEqual([row('sam'), statusOf('sam'), atService('sam')], before);
    isDown = null;
    assert.equal((await change('sam', { isActive, firstName: 'New' })).status, 200);
    assert.equal(row('sam').firstName, 'New');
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
  const saved = await change('sam', { isActive: true, firstName: 'New', sub_organizationId: null });
  assert.deepEqual([saved.status, saved.body.user.sub_organization, row('sam').firstName, row('sam').sub_organizationId, changes], [200, null, 'New', 1001 + SHIFT, []]);
  assert.deepEqual([(await change('sam', { sub_organizationId: 1001 })).status, row('sam').sub_organizationId], [409, 1001 + SHIFT]);
  assert.equal((await call(appRole, 'ada', { method: 'PUT', query: { id: 'sam' }, body: { roleId: 1 } })).status, 200, 'their role here can be set');
  assert.doesNotMatch(JSON.stringify([sam, one, saved.body]), /foreign/i, 'where else they belong is not told');
  assert.deepEqual([sam.isLinked, sam.workos_user_id, sam.lastActiveAt, one.isLinked, one.workos_user_id], [true, null, null, true, null], 'nor their account, nor when they were active there');
});

test('an organization changes only its own people, and only with yes or no', async () => {
  await people({ sam: { [THERE]: 'member' } }, { sam: { sub_organizationId: 1001 + SHIFT } });
  assert.deepEqual([(await change('sam', { isActive: false })).status, (await call(onePerson, 'ada', { method: 'DELETE', query: { id: 'sam' } })).status, (await call(onePerson, 'ada', { query: { id: 'sam' } })).status], [403, 403, 403]);
  assert.equal((await call(appRole, 'ada', { method: 'PUT', query: { id: 'sam' }, body: { roleId: 1 } })).status, 403);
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

    const refused = await change('sam', { isActive: true, firstName: 'New' });
    assert.deepEqual([refused.status, refused.body.error, row('sam').firstName, changes], [403, OFF_BY_EDWIND, 'sam', []]);
    assert.equal((await change('sam', { isActive: false, firstName: 'New' })).status, 200, 'the rest of the form can be saved');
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
