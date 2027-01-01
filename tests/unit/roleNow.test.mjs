// Run with: node --test tests/unit/roleNow.test.mjs
// A role or a membership that was taken away counts at the next request, also for somebody whose session
// was open and whose memberships are still kept in memory. And nobody loses one because our own row says
// something else than the sign-in service: one test for each way that can be. The real routes behind the
// real checks; only the sign-in service is a stand-in, which answers in pages of 10 as the real one does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
let service; // the memberships that the sign-in service knows
let putAnswer; // instead of the next change of a role
let lookAnswer; // instead of the next look at one membership
let meanwhile; // what happens while its next answer about somebody's memberships is under way
globalThis.fetch = async (request, { method = 'GET', body } = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  const [, id] = pathname.match(/\/organization_memberships\/(.+)$/) ?? [];
  if (method === 'DELETE') {
    service = service.filter((one) => id ? one.id !== id : !pathname.endsWith(`/organizations/${one.organization_id}`));
    return new Response(null, { status: 204 });
  }
  if (id && method === 'PUT') {
    if (putAnswer) return putAnswer();
    const one = service.find((membership) => membership.id === id);
    one.role = { slug: JSON.parse(body).role_slug };
    return Response.json(one);
  }
  if (id && method === 'GET') {
    if (lookAnswer) return lookAnswer();
    const one = service.find((membership) => membership.id === id);
    return one ? Response.json(one) : Response.json({ message: 'gone' }, { status: 404 });
  }
  if (/\/users\/[^/]+$/.test(pathname)) return Response.json({ object: 'user', id: pathname.split('/').at(-1), email: 'sam@two.test', email_verified: true });
  if (!pathname.endsWith('/organization_memberships')) throw new Error(`no test reaches the network: ${pathname}`);
  const organization = searchParams.get('organization_id');
  const all = service.filter((one) => one.user_id === searchParams.get('user_id') && (!organization || one.organization_id === organization));
  const data = structuredClone(all.slice(0, Number(searchParams.get('limit') ?? 10)));
  if (!organization && meanwhile) { const happens = meanwhile; meanwhile = null; await happens(); }
  return Response.json({ object: 'list', data, list_metadata: { after: data.length < all.length ? data.at(-1).id : null } });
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
const { lowerRole, mapRoleToPermissions } = await import('../../src/lib/auth/policyMap.js');
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const { default: changeRole } = await import('../../src/pages/api/admin/users/[id]/role.js');

const SAM = 'user_SAMSINTHETESTS';
const LONG_AGO = new Date(0);
const membership = (userId, workosId, organizationId, slug) => ({ object: 'organization_membership', id: `m-${userId}-${organizationId}`, user_id: workosId, organization_id: store.tables.organizations.find(({ id }) => id === organizationId).workos_org_id, status: 'active', role: { slug } });
const row = (userId, organizationId, role) => ({ id: `row-${userId}-${organizationId}`, userId, organizationId, workos_membership_id: `m-${userId}-${organizationId}`, workos_role: role, status: 'active', cached_at: LONG_AGO, updatedAt: LONG_AGO });
const rowOf = (userId, organizationId = 'own-org') => store.tables.organization_memberships.find((one) => one.userId === userId && one.organizationId === organizationId);

/** Sam with this role at the service, and Ada, who is an admin. `ours`: the role in Sam's row, if there is one */
async function people(role, ours) {
  const tables = twoOrganizations();
  const person = (id, workosId) => ({ id, workos_user_id: workosId, email: `${id}@two.test`, username: id, name: id, firstName: id, lastName: 'S', password: 'x', isActive: true, deletedAt: null, sub_organizationId: 1001, info: {} });
  tables.user.push(person('sam', SAM), person('ada', 'user_ADA'));
  tables.organization_memberships = [row('ada', 'own-org', 'admin'), ...(ours ? [row('sam', 'own-org', ours)] : [])];
  store = createSchemaDb(tables);
  service = [membership('sam', SAM, 'own-org', role), membership('ada', 'user_ADA', 'own-org', 'admin')];
  await nothingKept();
}
const nothingKept = () => { invalidateSubscriptionCache('own-org'); return Promise.all([SAM, 'user_ADA'].map((id) => invalidateClaimsCache(id))); };

const selections = new Map(); // making one takes a while
const selecting = (organizationId) => selections.get(organizationId) ?? selections.set(organizationId, encodeURIComponent(encrypt({ organizationId }))).get(organizationId);
async function call(handler, id, { method = 'GET', body = {}, query = {}, selected = 'own-org', session = {} } = {}) {
  const res = makeRes();
  const cookie = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: id, sessionId: 'made-up', ...session })}`, 'csrf-token=made-up', `edwind_current_org=${selecting(selected)}`].join('; ');
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  const set = [res.getHeader?.('Set-Cookie') ?? []].flat();
  return { status: res.statusCode, code: res.body?.code, body: res.body, isSignedOut: set.some((one) => one.startsWith(`${SESSION_COOKIE_NAME}=;`)) };
}
const forAdmins = createHandler({ scope: 'admin', GET: (req, res) => res.status(200).json({}) });
const whoAmI = createHandler({ GET: (req, res) => { const { role, isAdmin, normalizedRole, isClientAdmin, hierarchyLevel, permissions } = req.orgContext; res.status(200).json({ role, isAdmin, normalizedRole, isClientAdmin, hierarchyLevel, permissions }); } });
const opensAdmin = async (options) => (await call(forAdmins, SAM, options)).status;

test('a role that is taken away on the page for it counts at the next request, with all that came with it', async () => {
  await people('admin', 'admin');
  assert.equal(await opensAdmin(), 200);
  const before = (await call(whoAmI, SAM)).body;
  assert.deepEqual([before.role, before.isAdmin, before.permissions], ['admin', true, ['*:*']]);

  const { status, body } = await call(changeRole, 'user_ADA', { method: 'PUT', query: { id: 'sam' }, body: { role: 'member' } });
  assert.equal(status, 200, JSON.stringify(body));

  const refused = await call(forAdmins, SAM);
  assert.deepEqual([refused.status, refused.code], [403, 'ADMIN_REQUIRED']);
  assert.deepEqual((await call(whoAmI, SAM)).body, { role: 'member', isAdmin: false, normalizedRole: 'user', isClientAdmin: false, hierarchyLevel: 6, permissions: mapRoleToPermissions('member') });
  await nothingKept();
  assert.equal(await opensAdmin(), 403, 'and it stays so');
});

test('the last admin who is on stays an admin', async () => {
  const demote = (id, by = id, role = 'member') => call(changeRole, { sam: SAM, ada: 'user_ADA' }[by], { method: 'PUT', query: { id }, body: { role } });
  const roles = () => ['sam', 'ada'].map((id) => [rowOf(id).workos_role, service.find((one) => one.id === `m-${id}-own-org`).role.slug]);
  await people('member', 'member');
  const alone = await demote('ada');
  assert.deepEqual([alone.status, alone.body.error], [409, 'This is the only admin who is on. Make somebody else an admin first.']);
  assert.deepEqual(roles(), [['member', 'member'], ['admin', 'admin']], 'nothing has changed, at the service neither');
  assert.equal((await demote('ada', 'ada', 'admin')).status, 200, 'the same role is no change');
  assert.equal((await demote('sam', 'ada', 'admin')).status, 200);
  assert.deepEqual([(await demote('ada')).status, roles()], [200, [['admin', 'admin'], ['member', 'member']]], 'with another admin they can');

  // The service fails: put back, unless the membership was changed meanwhile
  for (const [happens, text, role] of [[() => {}, /^The role could not be changed/, 'admin'], [() => Object.assign(rowOf('sam'), { status: 'inactive', updatedAt: new Date(Date.now() + 5) }), /changed meanwhile/, 'member']]) {
    await people('admin', 'admin');
    let seen;
    putAnswer = () => { seen = rowOf('sam').workos_role; happens(); return Response.json({ message: 'down' }, { status: 400 }); };
    const { status, body } = await demote('sam', 'ada');
    putAnswer = null;
    assert.deepEqual([status, seen, rowOf('sam').workos_role], [500, 'member', role], 'less counts at once, before the service is asked');
    assert.match(body.error, text);
  }
  await people('member', 'member');
  putAnswer = () => { assert.equal(rowOf('sam').workos_role, 'member'); return Response.json({ message: 'down' }, { status: 400 }); };
  assert.deepEqual([(await demote('sam', 'ada', 'admin')).status, rowOf('sam').workos_role], [500, 'member'], 'more only after it');
  putAnswer = null;

  // Sam comes in as an admin, and is no admin any more, or off, when it is their turn
  for (const gone of [{ workos_role: 'member' }, { status: 'inactive' }]) {
    await people('admin', 'admin');
    const real = store.db.$transaction;
    store.db.$transaction = async (...args) => { store.db.$transaction = real; Object.assign(rowOf('sam'), gone); return real(...args); };
    assert.deepEqual([(await demote('ada', 'sam')).status, rowOf('ada').workos_role, service.find((one) => one.id === 'm-ada-own-org').role.slug], [409, 'admin', 'admin']);
  }
});

test('a role that may do less: the organization is held before anything is read, so that two admins take turns', async () => {
  await people('admin', 'admin');
  const transactions = stepsOfTransactions(store.db);
  assert.equal((await call(changeRole, 'user_ADA', { method: 'PUT', query: { id: 'sam' }, body: { role: 'member' } })).status, 200);
  const [[first, ...rest], [held, ...after], ...others] = transactions.filter((steps) => steps.some(([what]) => what === 'organization_memberships.updateMany'));
  assert.deepEqual(first, ['organizations.updateMany', { where: { id: 'own-org' }, data: { id: 'own-org' } }]);
  assert.ok(rest.length > 2);
  assert.deepEqual([held[0], after[0][0]], ['organization_memberships.updateMany', 'organization_memberships.findFirst'], 'afterwards the row is held before it is read');
  assert.deepEqual([others, rowOf('sam').workos_role], [[], 'member']);
});

test('only who is the owner of the platform now gets past an organization that is not paid', async () => {
  await people('owner', 'owner');
  store.tables.subscriptions = [{ id: 'unpaid', organizationId: 'own-org', planId: 'essential', status: 'suspended' }];
  assert.equal(await opensAdmin(), 200);
  rowOf('sam').workos_role = 'admin';
  const { status, code } = await call(forAdmins, SAM);
  assert.deepEqual([status, code], [403, 'SUBSCRIPTION_INACTIVE']);
});

test('our row never gives more than the sign-in service', async () => {
  await people('member', 'member');
  assert.equal(await opensAdmin(), 403);
  rowOf('sam').workos_role = 'admin';
  assert.equal(await opensAdmin(), 403);
  rowOf('sam').workos_role = 'owner';
  assert.equal(await opensAdmin(), 403);
});

test('nobody is lowered wrongly: a row that differs is written before the role is looked at', async (t) => {
  for (const [name, role, ours] of [
    ['invited with another role', 'admin', 'member'],
    ['given another role at the service itself', 'admin', 'project-manager'],
    ['another spelling', 'admin', 'Admin'],
    ['a role we do not know', 'admin', 'something else'],
    ['no row at all', 'admin', undefined],
  ]) {
    await t.test(name, async () => {
      await people(role, ours);
      assert.equal(await opensAdmin(), 200, 'the first request');
      assert.equal(rowOf('sam').workos_role, role);
      assert.equal(await opensAdmin(), 200, 'and the next one, from what is kept');
    });
  }

  await t.test('a project manager keeps the spelling and the rights of the service', async () => {
    for (const role of ['project-manager', 'Project Manager', 'instructor']) {
      await people(role, 'member');
      const first = (await call(whoAmI, SAM)).body;
      assert.deepEqual([first.role, first.permissions], [role, mapRoleToPermissions(role)]);
      assert.deepEqual((await call(whoAmI, SAM)).body, first);
    }
  });

  await t.test('the row in another organization, or of somebody else', async () => {
    await people('admin', 'admin');
    store.tables.organization_memberships.push(row('sam', 'foreign-org', 'member'));
    rowOf('ada').workos_role = 'member';
    assert.equal(await opensAdmin(), 200);
    assert.equal(await opensAdmin(), 200);
  });
});

test('a row that can\'t be written: then no memberships are kept, and nobody works with an older role', async () => {
  await people('admin', 'member');
  const { updateMany } = store.db.organization_memberships;
  store.db.organization_memberships.updateMany = async () => { throw new Error('no answer'); };
  assert.equal(await opensAdmin(), 503);
  store.db.organization_memberships.updateMany = updateMany;
  assert.equal(await opensAdmin(), 200, 'the next request asks again');
});

test('a slower answer from before a change here doesn\'t undo it', async () => {
  for (const [was, now, answer] of [['admin', 'member', 403], ['member', 'admin', 403]]) {
    await people(was, was);
    await call(changeRole, 'user_ADA', { method: 'PUT', query: { id: 'sam' }, body: { role: now } });
    service.find((one) => one.user_id === SAM).role = { slug: was }; // the answer that is still under way
    await nothingKept();
    assert.equal(await opensAdmin(), answer, 'never more than either of the two');
    assert.equal(rowOf('sam').workos_role, now);
  }
  Object.assign(rowOf('sam'), { updatedAt: LONG_AGO });
  await nothingKept();
  await opensAdmin();
  assert.equal(rowOf('sam').workos_role, 'member', 'later the service counts again');
});

test('somebody in more than 10 organizations: all are fetched, and the last one counts as the first', async () => {
  await people('admin', undefined);
  const more = Array.from({ length: 11 }, (_, index) => `more-${index}`);
  for (const id of more) {
    store.tables.organizations.push({ ...store.tables.organizations.find((one) => one.id === 'own-org'), id, workos_org_id: `org_${id}`, title: id });
    store.tables.organization_memberships.push(row('sam', id, 'admin'));
    service.push(membership('sam', SAM, id, 'admin'));
  }
  assert.equal(await opensAdmin({ selected: 'more-10' }), 200);
  assert.equal(await opensAdmin(), 200);
  const rows = store.tables.organization_memberships.filter(({ userId }) => userId === 'sam');
  assert.deepEqual([rows.length, rows.every(({ status }) => status === 'active')], [12, true]);
});

const GET = (req, res) => res.status(200).json({ in: req.orgContext && req.orgContext.organizationId });
const EVERYWHERE = {
  org: createHandler({ GET }),
  admin: forAdmins,
  auth: createHandler({ scope: 'auth', GET }),
  'auth, newcomers too': createHandler({ scope: 'auth', newcomers: true, GET }),
  'auth, switching too': createHandler({ scope: 'auth', switching: true, GET }),
};
const HAS_LEFT = [401, 'ACCOUNT_INACTIVE', true];
const answerOf = async (...request) => { const { status, code, isSignedOut } = await call(...request); return [status, code, isSignedOut]; };
/** As an administrator does it: first at the sign-in service, then here. `isListed`: whether the service lists it from then on */
function switchOff(organizationId = 'own-org', { isListed = false } = {}) {
  const there = service.find((one) => one.id === `m-sam-${organizationId}`);
  if (isListed) there.status = 'inactive'; else service.splice(service.indexOf(there), 1);
  Object.assign(rowOf('sam', organizationId), { status: 'inactive', updatedAt: new Date() });
  return there;
}
async function inTwo() {
  await people('admin', 'admin');
  service.push(membership('sam', SAM, 'foreign-org', 'admin'));
  store.tables.organization_memberships.push(row('sam', 'foreign-org', 'admin'));
}

test('a membership that is switched off counts at the next request, on every kind of route', async () => {
  for (const [scope, route] of Object.entries(EVERYWHERE)) {
    for (const isListed of [false, true]) {
      for (const selected of ['own-org', null]) {
        await people('admin', 'admin');
        assert.equal((await call(route, SAM)).status, 200, scope);
        switchOff('own-org', { isListed });
        assert.deepEqual(await answerOf(route, SAM, { selected }), HAS_LEFT, `${scope}, from what is kept`);
        await nothingKept();
        assert.deepEqual(await answerOf(route, SAM, { selected }), HAS_LEFT, `${scope}, asked again`);
        assert.equal(rowOf('sam').status, 'inactive');
      }
    }
  }
});

test('one that is switched off at the service only: from the next fetch, whether it is listed or not', async () => {
  for (const isListed of [false, true]) {
    for (const ours of ['admin', undefined]) {
      await people('admin', ours);
      if (isListed) service[0].status = 'inactive'; else service.shift();
      const isKnown = isListed || ours;
      assert.deepEqual(await answerOf(EVERYWHERE.org, SAM), isKnown ? HAS_LEFT : [403, 'ORGANIZATION_ACCESS_DENIED', false]);
      assert.equal(rowOf('sam')?.status, isKnown ? 'inactive' : undefined);
    }
  }
  await people('admin', 'admin');
  Object.assign(rowOf('sam'), { updatedAt: new Date() }); // so the look-up leaves it as it is
  service[0].status = 'inactive';
  assert.deepEqual(await answerOf(forAdmins, SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false], 'our row alone gives nothing');
  assert.equal(rowOf('sam').status, 'active');
});

test('an invitation that isn\'t accepted yet gives nothing, and isn\'t taken for a membership', async () => {
  await people('admin', undefined);
  service[0].status = 'pending';
  assert.deepEqual(await answerOf(EVERYWHERE.org, SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false]);
  assert.equal(rowOf('sam'), undefined);
});

test('somebody in two organizations: the other one goes on, and the one that is switched off can\'t be selected', async () => {
  const route = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;
  for (const isListed of [false, true]) {
    await inTwo();
    for (const selected of ['own-org', 'foreign-org']) assert.equal(await opensAdmin({ selected }), 200);
    switchOff('own-org', { isListed });
    for (const again of [false, true]) {
      if (again) await nothingKept();
      for (const scope of ['org', 'admin', 'auth']) assert.deepEqual(await answerOf(EVERYWHERE[scope], SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false], scope);
      assert.deepEqual((await call(EVERYWHERE['auth, switching too'], SAM)).body, { in: null });
      assert.equal(await opensAdmin({ selected: 'foreign-org' }), 200);

      for (const selected of ['own-org', null]) {
        const { body } = await call(await route('user'), SAM, { selected });
        assert.deepEqual([body.organizationId, body.role, body.memberships.length], ['foreign-org', 'admin', 1]);
      }
      const { body: { memberships } } = await call(await route('user/profile'), SAM, { selected: 'foreign-org' });
      assert.deepEqual(memberships.map((one) => one.organizationId), ['foreign-workos-org']);
      const { body: { organizations } } = await call(await route('organization/list-parent-organizations'), SAM);
      assert.deepEqual(organizations.map(({ id }) => id), ['foreign-org']);
      for (const [path, body] of [['organization/switch-parent-organization', { organizationId: 'own-org' }], ['organization/switch-organization', { subOrganizationId: 1002 }]]) {
        assert.equal((await call(await route(path), SAM, { method: 'POST', body, selected: 'foreign-org' })).status, 403, path);
      }
    }
    const { body: { user } } = await call(await route('auth/refresh-user'), SAM, { method: 'POST' });
    assert.deepEqual(user.memberships.map((one) => one.organizationId), ['foreign-workos-org']);
    assert.equal(rowOf('sam').status, 'inactive');
  }
});

test('a membership that is taken out of the records counts at the next request too', async () => {
  await inTwo();
  for (const selected of ['own-org', 'foreign-org']) assert.equal(await opensAdmin({ selected }), 200);
  service.shift(); // as the owner console does it: ended at the service, and then the row is deleted
  store.tables.organization_memberships.splice(store.tables.organization_memberships.indexOf(rowOf('sam')), 1);
  for (const again of [false, true]) {
    if (again) await nothingKept();
    assert.deepEqual(await answerOf(forAdmins, SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false]);
    assert.equal(await opensAdmin({ selected: 'foreign-org' }), 200);
  }
});

test('the first requests of a page at the same moment write one row, and all get through', async () => {
  await people('admin', undefined);
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => opensAdmin())), Array(6).fill(200));
  assert.equal(store.tables.organization_memberships.filter(({ userId }) => userId === 'sam').length, 1);
});

test('switched off in one, and the other organization is off: signed out', async () => {
  await inTwo();
  await opensAdmin();
  switchOff();
  store.tables.organizations.find(({ id }) => id === 'foreign-org').status = 'inactive';
  for (const selected of ['own-org', 'foreign-org', null]) assert.deepEqual(await answerOf(EVERYWHERE.auth, SAM, { selected }), [401, 'ORGANIZATION_INACTIVE', true]);
});

test('switched on again: it counts at once', async () => {
  await people('admin', 'admin');
  await opensAdmin();
  service.push(switchOff());
  assert.deepEqual(await answerOf(forAdmins, SAM), HAS_LEFT);
  Object.assign(rowOf('sam'), { status: 'active', updatedAt: new Date() });
  assert.equal(await opensAdmin(), 200);
  await nothingKept();
  assert.equal(await opensAdmin(), 200);
});

test('a slower answer from before doesn\'t switch a membership on again, or off', async () => {
  await people('admin', 'admin');
  service.push(switchOff()); // the answer that is still under way
  assert.deepEqual(await answerOf(forAdmins, SAM), HAS_LEFT);
  assert.equal(rowOf('sam').status, 'inactive');
  Object.assign(rowOf('sam'), { updatedAt: new Date(Date.now() - 61_000) });
  await nothingKept(); // as at the next sign-in
  assert.equal(await opensAdmin(), 200, 'switched on at the service itself, a minute later');

  await people('admin', 'admin');
  const there = service.shift();
  Object.assign(rowOf('sam'), { updatedAt: new Date() }); // switched on just now
  assert.deepEqual(await answerOf(forAdmins, SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false], 'not signed out');
  assert.equal(rowOf('sam').status, 'active');
  service.push(there);
  assert.equal(await opensAdmin(), 200, 'the next request asks again');
});

test('a fetch writes only what changed', async () => {
  await people('admin', 'admin');
  assert.equal(await opensAdmin(), 200);
  assert.equal(rowOf('sam').updatedAt, LONG_AGO);
  service[0].id = 'm-another'; // left, and came back
  await nothingKept();
  assert.equal(await opensAdmin(), 200);
  assert.deepEqual([rowOf('sam').workos_membership_id, rowOf('sam').status], ['m-another', 'active']);
});

test('the memberships that other checks read are the same', async () => {
  const { getClaimsFromRequest } = await import('../../src/lib/auth/claimsManager.js');
  const { WorkOS } = await import('@workos-inc/node');
  const seen = createHandler({ scope: 'auth', GET: async (req, res) => res.status(200).json((await getClaimsFromRequest(req, new WorkOS())).organizations.map(({ orgId, role }) => [orgId, role])) });
  await inTwo();
  assert.equal((await call(seen, SAM, { selected: 'foreign-org' })).body.length, 2);
  switchOff();
  rowOf('sam', 'foreign-org').workos_role = 'member';
  assert.deepEqual((await call(seen, SAM, { selected: 'foreign-org' })).body, [['foreign-org', 'member']]);
});

test('a public route goes on for somebody who was switched off, so they can sign out', async () => {
  await people('admin', 'admin');
  await opensAdmin();
  switchOff();
  assert.equal((await call(createHandler({ scope: 'public', GET }), SAM)).status, 200);
});

test('a platform admin who was switched off isn\'t signed out, for the owner console', async () => {
  await people('admin', 'admin');
  process.env.PLATFORM_ADMIN_USER_IDS = SAM;
  switchOff();
  assert.deepEqual(await answerOf(EVERYWHERE.auth, SAM).finally(() => { delete process.env.PLATFORM_ADMIN_USER_IDS; }), [403, 'ORGANIZATION_ACCESS_DENIED', false]);
});

test('which of two roles may do less, whatever its spelling', () => {
  const order = [['owner', 'Owner'], ['admin', 'Admin', 'Organization Admin', 'org admin', 'administrator'], ['org-admin'], ['Project Manager'], ['Instructor', 'instructor'], ['Participant'], ['Viewer'], ['member', 'Member', 'user', 'project-manager', 'something else']];
  order.forEach((names, index) => names.forEach((role) => {
    for (const same of names) assert.equal(lowerRole(role, same), role, `${role} and ${same}`);
    for (const less of order.slice(index + 1).flat()) {
      assert.equal(lowerRole(role, less), less, `${role} and ${less}`);
      assert.equal(lowerRole(less, role), less, `${less} and ${role}`);
    }
    for (const none of [undefined, null, '']) assert.equal(lowerRole(role, none), role);
  }));
});

// Somebody is taken out while a look-up of theirs is under way: it asked the service before, and answers after

const { default: removePerson } = await import('../../src/pages/api/internal/organizations/[id]/users/[userId].js');
const { default: removeOrganization } = await import('../../src/pages/api/internal/organizations/[id]/index.js');
const { default: saveProfile } = await import('../../src/pages/api/user/profile.js');
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
Object.assign(getStripe().customers, { search: async () => ({ data: [] }) });
Object.assign(getStripe().checkout.sessions, { list: async () => ({ data: [] }) });

/** With the real pages of the owner console, by Pat, who works in the other organization */
const PAT = 'user_PATOWNSTHEPLATFORM';
let removals; // what those pages answered
async function asOwner(handler, options) {
  process.env.PLATFORM_ADMIN_USER_IDS = PAT;
  const { status } = await call(handler, PAT, { method: 'DELETE', selected: 'foreign-org', ...options }).finally(() => { delete process.env.PLATFORM_ADMIN_USER_IDS; });
  removals.push(status);
}
const REMOVALS = {
  'one person': () => asOwner(removePerson, { query: { id: 'own-org', userId: 'sam' } }),
  'the whole organization': () => asOwner(removeOrganization, { query: { id: 'own-org' }, body: { confirmTitle: 'Own organization' } }),
};
async function toRemove() {
  await inTwo();
  store.tables.user.push({ ...store.tables.user.find(({ id }) => id === 'ada'), id: 'pat', workos_user_id: PAT, email: 'pat@two.test', username: 'pat', sub_organizationId: null });
  store.tables.organization_memberships.push(row('pat', 'foreign-org', 'admin'));
  service.push(membership('pat', PAT, 'foreign-org', 'admin'));
  store.tables.subscriptions = []; // nothing to end at the payment service
  removals = [];
  await nothingKept();
}
const withoutRow = () => store.tables.organization_memberships.splice(store.tables.organization_memberships.indexOf(rowOf('sam')), 1);
const idsOf = () => store.tables.organization_memberships.filter(({ userId, status }) => userId === 'sam' && status === 'active').map((one) => one.workos_membership_id);
const isOutForGood = async (why) => {
  for (const again of [false, true]) {
    if (again) await nothingKept();
    assert.notEqual(await opensAdmin(), 200, why);
    assert.equal(await opensAdmin({ selected: 'foreign-org' }), 200, `${why}: the other one goes on`);
    assert.deepEqual(idsOf(), ['m-sam-foreign-org'], why);
  }
};

test('somebody who is taken out while a look-up is under way doesn\'t come back by it', async () => {
  const { default: refreshUser } = await import('../../src/pages/api/auth/refresh-user.js');
  for (const [what, remove] of Object.entries(REMOVALS)) {
    for (const [route, method] of [[forAdmins, 'GET'], [refreshUser, 'POST']]) {
      await toRemove();
      meanwhile = remove;
      const { status } = await call(route, SAM, { method });
      assert.deepEqual([meanwhile, removals], [null, [200]], 'it was under way');
      if (route === forAdmins) assert.notEqual(status, 200, what);
      await isOutForGood(what);
    }
  }
  for (const [what, remove] of Object.entries(REMOVALS)) {
    await toRemove();
    withoutRow(); // a membership that was never looked up before
    meanwhile = remove;
    assert.notEqual(await opensAdmin(), 200);
    assert.deepEqual(removals, [200]);
    await isOutForGood(`${what}, without a row`);
  }
});

test('the permissions of kept claims are the ones of the lower role', async () => {
  const { asRecorded } = await import('../../src/lib/auth/claimsBuilder.js');
  await inTwo();
  rowOf('sam').workos_role = 'member';
  const kept = { userId: 'sam', workos_user_id: SAM, organizations: [{ orgId: 'own-org', role: 'admin', permissions: mapRoleToPermissions('admin') }] };
  const { organizations: [{ role, permissions }] } = await asRecorded(kept);
  assert.deepEqual([role, permissions], ['member', mapRoleToPermissions('member')]);
  assert.notDeepEqual(permissions, mapRoleToPermissions('admin'));
});

test('a membership in an organization that is being deleted counts as ended', async () => {
  await toRemove();
  withoutRow();
  const organization = store.tables.organizations.find(({ id }) => id === 'own-org');
  Object.assign(organization, { status: 'inactive', info: { deletionStartedAt: new Date().toISOString() } });
  assert.notEqual(await opensAdmin(), 200);
  await isOutForGood('halfway');
  assert.equal(rowOf('sam').status, 'inactive', 'it says that they belonged somewhere');

  // Later too, while the deletion isn't finished and the sign-in service still has the membership
  rowOf('sam').updatedAt = LONG_AGO;
  await isOutForGood('much later');
  assert.equal(rowOf('sam').status, 'inactive', 'it stays ended');

  // The deletion was given up
  Object.assign(organization, { status: 'active', info: {} });
  assert.notEqual(await opensAdmin(), 200, 'not by itself');
  rowOf('sam').updatedAt = new Date(Date.now() - 61000);
  await nothingKept();
  await opensAdmin();
  assert.equal(await opensAdmin(), 200);
});

test('nothing is written for somebody who is deleted at that very moment', async () => {
  const deletedFirst = () => {
    const { $transaction } = store.db;
    store.db.$transaction = (work) => {
      store.db.$transaction = $transaction;
      store.tables.user = store.tables.user.filter(({ id }) => id !== 'sam');
      return $transaction(work);
    };
  };
  await toRemove();
  withoutRow();
  deletedFirst();
  assert.notEqual(await opensAdmin(), 200);
  assert.equal(rowOf('sam'), undefined);

  await toRemove();
  await opensAdmin();
  deletedFirst();
  assert.equal((await call(saveProfile, SAM, { method: 'PUT', body: { bio: 'new' } })).status, 404);
});

test('the note of it is read when it is their turn, not before', async () => {
  const removedFirst = () => {
    const { $transaction } = store.db;
    store.db.$transaction = async (work) => {
      store.db.$transaction = $transaction;
      await REMOVALS['one person']();
      return $transaction(work);
    };
  };
  // A look-up that has its answer and found no row, right before it writes one
  await toRemove();
  withoutRow();
  removedFirst();
  assert.notEqual(await opensAdmin(), 200);
  assert.deepEqual(removals, [200]);
  await isOutForGood('writing the row');

  // Somebody who saves their profile at that moment keeps the note, and what else is in their info
  await toRemove();
  await opensAdmin();
  removedFirst();
  const { status, body } = await call(saveProfile, SAM, { method: 'PUT', body: { bio: 'new', lastName: 'Lee' }, selected: 'foreign-org' });
  assert.deepEqual([status, removals, body.updated.bio, body.updated.lastName], [200, [200], 'new', 'Lee']);
  const { info, name } = store.tables.user.find(({ id }) => id === 'sam');
  assert.deepEqual([info.bio, name, Object.keys(info.endedMemberships)], ['new', 'sam Lee', ['m-sam-own-org']]);
});

test('a person is held before their info is read, so that the note can\'t be missed or lost', async () => {
  await toRemove();
  withoutRow();
  const steps = [];
  const { $transaction } = store.db;
  store.db.$transaction = (work) => $transaction((tx) => {
    const user = new Proxy(tx.user, { get: (table, name) => (...args) => { steps.push(name); return table[name](...args); } });
    return work(Object.assign(Object.create(tx), { user }));
  });
  assert.equal(await opensAdmin(), 200);
  assert.deepEqual(steps.splice(0), ['updateMany', 'findUnique'], 'a look-up that writes a row');
  assert.equal((await call(saveProfile, SAM, { method: 'PUT', body: { bio: 'new' } })).status, 200);
  assert.deepEqual(steps.splice(0), ['updateMany', 'findUnique', 'update'], 'the profile');
});

test('whoever is invited again right after that gets in at once', async () => {
  const invitedAgain = () => service.push({ ...membership('sam', SAM, 'own-org', 'member'), id: 'm-again' });
  const isIn = async (why) => {
    await nothingKept();
    const { status, body } = await call(whoAmI, SAM);
    assert.deepEqual([status, body.role], [200, 'member'], why);
    assert.deepEqual([rowOf('sam').workos_membership_id, rowOf('sam').status], ['m-again', 'active'], why);
  };
  await toRemove();
  meanwhile = REMOVALS['one person'];
  await opensAdmin();
  assert.deepEqual(removals, [200]);
  invitedAgain();
  await isIn('taken out in the console');
  const now = service;
  service = [membership('sam', SAM, 'own-org', 'admin')]; // an answer from before all that
  await nothingKept();
  assert.equal(await opensAdmin(), 403);
  service = now;
  await isIn('also after a slower answer');

  await people('admin', 'admin');
  await opensAdmin();
  switchOff();
  assert.deepEqual(await answerOf(EVERYWHERE.org, SAM), HAS_LEFT);
  invitedAgain();
  await isIn('ended at the service');

  // Their row is changed by somebody else right after this look-up has read it
  switchOff();
  service.length = 0;
  service.push({ ...membership('sam', SAM, 'own-org', 'admin'), id: 'm-third' });
  const { findFirst } = store.db.organization_memberships;
  store.db.organization_memberships.findFirst = async (args) => {
    const found = structuredClone(await findFirst(args));
    Object.assign(rowOf('sam'), { workos_membership_id: 'm-third', workos_role: 'member', status: 'active', updatedAt: new Date() });
    return found;
  };
  await nothingKept();
  assert.equal(await opensAdmin(), 403);
  assert.equal(rowOf('sam').workos_role, 'member');
});

test('a membership that ended is noted for a minute', async () => {
  const { wasEnded, withEnded } = await import('../../src/lib/auth/endedMemberships.js');
  const now = new Date();
  const ago = (seconds) => new Date(now - seconds * 1000).toISOString();
  const info = { bio: 'b', endedMemberships: { old: ago(61), recent: ago(50) } };
  assert.deepEqual(['old', 'recent', 'other'].map((id) => wasEnded(info, id, now)), [false, true, false]);
  for (const none of [null, undefined, {}, { endedMemberships: null }]) assert.equal(wasEnded(none, 'old', now), false);
  const next = withEnded(info, ['new'], now);
  assert.deepEqual([next.bio, Object.keys(next.endedMemberships)], ['b', ['recent', 'new']]);
  assert.equal(next.endedMemberships.recent, info.endedMemberships.recent);
  assert.equal(wasEnded(next, 'new', now), true);
  assert.deepEqual(Object.keys(withEnded(null, ['new'], now).endedMemberships), ['new']);
});

test('what a session was started with counts for that role only, and never for a request', async () => {
  const { default: user } = await import('../../src/pages/api/user.js');
  const { getClaimsFromRequest } = await import('../../src/lib/auth/claimsManager.js');
  const { WorkOS } = await import('@workos-inc/node');
  const session = { permissions: ['access-projects-dashboard', 'projects:*'], role: 'project-manager', organizationId: 'own-workos-org' };
  const shown = async (options) => (await call(user, SAM, { session, ...options })).body.permissions.includes('access-projects-dashboard');
  const claimed = createHandler({ scope: 'auth', GET: async (req, res) => res.status(200).json((await getClaimsFromRequest(req, new WorkOS())).organizations.map(({ permissions }) => permissions)) });

  await inTwo();
  service.find((one) => one.id === 'm-sam-own-org').role = { slug: 'project-manager' };
  const elsewhere = service.find((one) => one.id === 'm-sam-foreign-org');
  elsewhere.role = { slug: 'project-manager' };
  assert.equal(await shown({ selected: 'foreign-org' }), false, 'the same role in another organization');
  elsewhere.role = { slug: 'member' };
  assert.equal(await shown(), true);
  assert.equal(await shown({ selected: 'foreign-org' }), false, 'in another organization');
  assert.deepEqual((await call(whoAmI, SAM, { session })).body.permissions, mapRoleToPermissions('project-manager'));
  assert.deepEqual((await call(claimed, SAM, { session })).body, [mapRoleToPermissions('project-manager'), mapRoleToPermissions('member')]);

  const there = service.shift();
  service[1].role = { slug: 'project-manager' };
  assert.equal(await shown(), false, 'the role is one they have somewhere else');
  service.unshift(there);

  await call(changeRole, 'user_ADA', { method: 'PUT', query: { id: 'sam' }, body: { role: 'member' } });
  for (const again of [false, true]) {
    if (again) await nothingKept();
    assert.equal(await shown(), false, 'with another role');
    assert.deepEqual((await call(whoAmI, SAM, { session })).body.permissions, mapRoleToPermissions('member'));
    assert.deepEqual((await call(claimed, SAM, { session })).body[0], mapRoleToPermissions('member'));
  }
});

test('nobody\'s memberships are asked for in pages of 10', async () => {
  let calls = 0;
  for await (const path of glob('src/**/*.js', { cwd: new URL('../../', import.meta.url) })) {
    for (const [, options] of readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').matchAll(/\.listOrganizationMemberships\(([^)]*)\)/g)) {
      calls += 1;
      assert.match(options, /limit: 100\b|organizationId:/, path);
    }
  }
  assert.ok(calls >= 5, `${calls} calls`);
});

// Our own row says more than what this server remembers. Time stands still here, unless a test moves it

const { rebuildClaimsFromWorkOS, syncMembershipsToDatabase } = await import('../../src/lib/auth/claimsBuilder.js');
const { WorkOS } = await import('@workos-inc/node');
const { default: listSubOrganizations } = await import('../../src/pages/api/organization/list-organizations.js');
const SECONDS = 1000;
const MINUTES = 60 * SECONDS;
const NEXT_LOOK_UP = 16 * MINUTES;
const atService = () => service.find((one) => one.id === 'm-sam-own-org');
const give = (role, id = 'sam') => call(changeRole, 'user_ADA', { method: 'PUT', query: { id }, body: { role } });
/** Another server asks the sign-in service. What this one remembers stays */
const onAnotherServer = () => rebuildClaimsFromWorkOS(SAM, new WorkOS());

/** Sam was here a moment ago with this role, so it is remembered. @returns {(ms: number) => void} Lets time go by */
async function remembered(t, role, ours = role) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await people(role, ours);
  assert.equal(await opensAdmin(), role === 'admin' ? 200 : 403);
  return (ms) => t.mock.timers.tick(ms);
}

test('a role that is given on the page for it counts at the next request, with all that comes with it', async (t) => {
  const wait = await remembered(t, 'member');
  const places = async () => (await call(listSubOrganizations, SAM)).body.subOrganizations.map(({ id }) => id).sort();
  assert.deepEqual(await places(), [1001]);
  wait(5 * SECONDS);
  assert.equal((await give('admin')).status, 200);
  assert.equal(await opensAdmin(), 200);
  const { role, isAdmin, permissions } = (await call(whoAmI, SAM)).body;
  assert.deepEqual([role, isAdmin, permissions], ['admin', true, ['*:*']]);
  assert.deepEqual(await places(), [1001, 1002]);
  assert.equal((await give('member')).status, 200);
  assert.equal(await opensAdmin(), 403, 'and taken away again');
  assert.deepEqual(await places(), [1001]);
});

test('the list of sub-organizations is read when it is asked for', async (t) => {
  await remembered(t, 'admin');
  store.tables.sub_organizations.push({ ...store.tables.sub_organizations.find(({ id }) => id === 1001), id: 1003, title: 'New' });
  const { body } = await call(listSubOrganizations, SAM);
  assert.deepEqual(body.subOrganizations.map(({ id }) => id).sort(), [1001, 1002, 1003]);
});

test('two servers that asked at different times: the later answer counts, up and down', async (t) => {
  const wait = await remembered(t, 'member');
  wait(1 * MINUTES);
  atService().role = { slug: 'admin' };
  assert.equal(await opensAdmin(), 403, 'nobody has asked since');
  await onAnotherServer();
  assert.equal(await opensAdmin(), 200);
  wait(2 * MINUTES);
  atService().role = { slug: 'member' };
  await onAnotherServer();
  assert.equal(await opensAdmin(), 403);

  // This one asked last. An answer that another server got before that gives nothing more
  wait(2 * MINUTES);
  const [askedAt, answer] = [Date.now(), [{ id: 'm-sam-own-org', organizationId: atService().organization_id, status: 'active', role: { slug: 'admin' } }]];
  wait(10 * SECONDS);
  await nothingKept();
  assert.equal(await opensAdmin(), 403);
  await syncMembershipsToDatabase(SAM, answer, askedAt);
  assert.deepEqual([rowOf('sam').workos_role, rowOf('sam').cached_at.getTime()], ['admin', askedAt], 'a row says when the service was asked');
  assert.equal(await opensAdmin(), 403);
  withoutRow();
  await syncMembershipsToDatabase(SAM, answer, askedAt);
  assert.equal(rowOf('sam').cached_at.getTime(), askedAt, 'a new row too');
});

test('the clocks of two servers can differ a little: then the lower role counts, until the next look-up', async (t) => {
  for (const [seconds, answer] of [[1, 403], [3, 200]]) {
    const wait = await remembered(t, 'member');
    wait(seconds * SECONDS);
    await give('admin');
    assert.equal(await opensAdmin(), answer, `${seconds} seconds`);
    wait(NEXT_LOOK_UP);
    assert.equal(await opensAdmin(), 200);
    t.mock.timers.reset();
  }
});

test('a role that is changed while the service is being asked counts too', async (t) => {
  const { default: refreshUser } = await import('../../src/pages/api/auth/refresh-user.js');
  for (const [route, method] of [[forAdmins, 'GET'], [refreshUser, 'POST']]) {
    const wait = await remembered(t, 'member');
    if (route === forAdmins) await nothingKept(); // the other one always asks, itself
    let answered;
    meanwhile = async () => { wait(3 * SECONDS); answered = await give('admin'); atService().role = { slug: 'admin' }; };
    await call(route, SAM, { method });
    assert.deepEqual([meanwhile, answered.status], [null, 200]);
    if (route === refreshUser) wait(1 * MINUTES + SECONDS); // until then the older answer is remembered
    assert.equal(await opensAdmin(), 200);
    t.mock.timers.reset();
  }
});

test('signing in passes on when the service was asked', () => {
  const source = readFileSync(new URL('../../src/pages/callback.js', import.meta.url), 'utf8');
  assert.match(source, /const fetchMemberships = async \(\) => \{\s+askedAt = Date\.now\(\);/);
  assert.match(source, /buildAndCacheClaims\(user\.id, memberships, askedAt\)/);
});

test('a row that is newer counts for no longer than the next look-up', async (t) => {
  const wait = await remembered(t, 'member');
  wait(5 * SECONDS);
  await give('admin');
  assert.equal(await opensAdmin(), 200);
  atService().role = { slug: 'member' }; // at the sign-in service itself
  wait(NEXT_LOOK_UP);
  assert.deepEqual([await opensAdmin(), rowOf('sam').workos_role], [403, 'member']);
});

test('the role of the platform\'s owner is never taken from a row, however new it is', async (t) => {
  for (const role of ['member', 'admin']) {
    const wait = await remembered(t, role);
    store.tables.subscriptions = [{ id: 'unpaid', organizationId: 'own-org', planId: 'essential', status: 'suspended' }];
    wait(5 * SECONDS);
    for (const owner of ['owner', ' Owner ']) {
      Object.assign(rowOf('sam'), { workos_role: owner, cached_at: new Date() });
      assert.equal((await call(forAdmins, SAM)).code, 'SUBSCRIPTION_INACTIVE');
      store.tables.organization_memberships.push({ ...row('sam', 'foreign-org', owner), cached_at: new Date() });
      assert.equal(await opensAdmin({ selected: 'foreign-org' }), 403);
      store.tables.organization_memberships.pop();
    }
    t.mock.timers.reset();
  }
});

test('a membership that came since the last look-up counts, but not every row does', async (t) => {
  const wait = await remembered(t, 'admin');
  wait(5 * SECONDS);
  const there = store.tables.organizations.find(({ id }) => id === 'foreign-org');
  const add = (more) => store.tables.organization_memberships.push({ ...row('sam', 'foreign-org', 'admin'), cached_at: new Date(), updatedAt: new Date(), ...more });
  for (const [name, change, answer] of [
    ['a new one', () => add(), 200],
    ['one with a role that may do less', () => add({ workos_role: 'member' }), 403],
    ['an old one', () => add({ cached_at: LONG_AGO }), 403],
    ['one that is off', () => add({ status: 'inactive' }), 403],
    ['of somebody else', () => add({ userId: 'ada' }), 403],
    ['in an organization that is off', () => { add(); there.status = 'inactive'; }, 403],
    ['in one that is deleted', () => { add(); there.deletedAt = new Date(); }, 401], // it isn't found, so none is selected
    ['in one that is being deleted', () => { add(); there.info = { deletionStartedAt: new Date().toISOString() }; }, 403],
  ]) {
    const [rows, before] = [store.tables.organization_memberships.length, { ...there }];
    change();
    assert.equal(await opensAdmin({ selected: 'foreign-org' }), answer, name);
    assert.equal(await opensAdmin(), 200, `${name}: the first organization goes on`);
    store.tables.organization_memberships.length = rows;
    for (const name of Object.keys(there)) delete there[name];
    Object.assign(there, before);
  }
  add();
  assert.equal(await opensAdmin({ selected: 'foreign-org' }), 200);
  store.tables.organization_memberships.pop();
  assert.equal(await opensAdmin({ selected: 'foreign-org' }), 403, 'and a row that is gone gives nothing');
});

test('somebody whose role was given a moment ago and who is taken out: that counts at once', async (t) => {
  const wait = await remembered(t, 'member');
  wait(5 * SECONDS);
  await give('admin');
  assert.equal(await opensAdmin(), 200);
  service = service.filter((one) => one !== atService());
  withoutRow();
  assert.deepEqual(await answerOf(forAdmins, SAM), [403, 'ORGANIZATION_ACCESS_DENIED', false]);
});

test('a row that changes in another way gives no older role', async (t) => {
  const wait = await remembered(t, 'member', 'member');
  wait(5 * SECONDS);
  Object.assign(rowOf('sam'), { workos_role: 'admin', status: 'active', updatedAt: new Date() }); // its role is from long ago
  assert.equal(await opensAdmin(), 403);
});

test('a role that is taken away, and the service answers with an error: it is asked what is true', async (t) => {
  const down = () => Response.json({ message: 'down' }, { status: 400 });
  for (const [name, there, look, status, text, ours, opens] of [
    ['it was changed', () => { atService().role = { slug: 'member' }; }, null, 200, null, 'member', 403],
    ['it was not', () => {}, null, 500, /^The role could not be changed/, 'admin', 200],
    ['the membership has ended there', () => { service = service.filter((one) => one !== atService()); }, null, 200, null, 'member', 403],
    ['it has a role that may do more', () => { atService().role = { slug: 'instructor' }; }, null, 500, /^The role could not be changed/, 'admin', 200],
    ['no answer', () => {}, down, 500, /didn't say whether/, 'member', 403],
  ]) {
    const wait = await remembered(t, 'admin');
    const before = rowOf('sam').cached_at;
    wait(5 * SECONDS);
    putAnswer = () => { there(); return down(); };
    lookAnswer = look;
    const { status: answered, body } = await give('member').finally(() => { putAnswer = null; lookAnswer = null; });
    assert.deepEqual([answered, rowOf('sam').workos_role], [status, ours], name);
    if (text) assert.match(body.error, text);
    if (ours === 'admin') assert.deepEqual(rowOf('sam').cached_at, before, 'as old as it was');
    assert.equal(await opensAdmin(), opens, name);
    t.mock.timers.reset();
  }
});

test('a role that is given while somebody takes it away: the one that takes away counts', async (t) => {
  const wait = await remembered(t, 'member');
  wait(5 * SECONDS);
  putAnswer = () => { wait(1 * SECONDS); Object.assign(rowOf('sam'), { workos_role: 'member', cached_at: new Date() }); return Response.json(atService()); };
  assert.equal((await give('admin').finally(() => { putAnswer = null; })).status, 200);
  assert.deepEqual([rowOf('sam').workos_role, await opensAdmin()], ['member', 403]);
});

/** Every order in which the steps of these two can happen; each one's own stay in order */
const orders = (one, other) => (!one.length || !other.length ? [[...one, ...other]] : [
  ...orders(one.slice(1), other).map((rest) => [one[0], ...rest]),
  ...orders(one, other.slice(1)).map((rest) => [other[0], ...rest]),
]);

test('two people who change the same role at the same moment: our row never says more than the service, in any order', async (t) => {
  const steps = (role) => ['asks', 'is carried out', 'gets the answer'].map((step) => [role, step]);
  let tried = 0;
  const reactions = ['answers', 'fails, and has done it', 'fails, and has not', 'fails, has done it, and says nothing'];
  for (const [before, admin, member] of [['member', 0, 0], ['admin', 0, 0], ['admin', 0, 1], ['admin', 0, 2], ['admin', 0, 3], ['admin', 1, 0], ['admin', 2, 0]]) {
    const reactionTo = { admin: reactions[admin], member: reactions[member] };
    for (const order of orders(steps('admin'), steps('member'))) {
      const wait = await remembered(t, before);
      const under = {}; // the two changes, while the service is being asked
      let arrived;
      putAnswer = () => new Promise((answer) => { arrived(answer); });
      if (reactionTo.member.endsWith('says nothing')) lookAnswer = () => Response.json({ message: 'down' }, { status: 400 });
      for (const [role, step] of order) {
        wait(3 * SECONDS);
        if (step === 'asks') {
          const isAsked = new Promise((resolve) => { arrived = resolve; });
          const isDone = give(role);
          under[role] = { answer: await isAsked, isDone };
        } else if (step === 'is carried out') atService().role = { slug: reactionTo[role] === 'fails, and has not' ? atService().role.slug : role };
        else {
          under[role].answer(reactionTo[role] === 'answers' ? Response.json(atService()) : Response.json({ message: 'down' }, { status: 400 }));
          await under[role].isDone;
        }
      }
      putAnswer = lookAnswer = null;
      const [ours, theirs] = [rowOf('sam').workos_role, atService().role.slug];
      const text = `${before}; ${JSON.stringify(reactionTo)}; ${order.map((one) => one.join(' ')).join(', ')}: ${ours} here, ${theirs} there`;
      assert.equal(lowerRole(theirs, ours), ours, text);
      assert.equal(await opensAdmin(), ours === 'admin' && theirs === 'admin' ? 200 : 403, text);
      tried += 1;
      t.mock.timers.reset();
    }
  }
  assert.equal(tried, 7 * 20);
});

test('two roles that may do less are given at the same moment: the lower one stays, whoever is the last to finish', async (t) => {
  const { lowerRoleOf } = await import('../../src/lib/organization/organizationPeople.js');
  for (const roles of [['instructor', 'member'], ['member', 'instructor']]) {
    for (const finish of [[0, 1], [1, 0]]) {
      await remembered(t, 'admin');
      const both = [];
      for (const role of roles) both.push(await lowerRoleOf(store.db, 'sam', 'own-org', role));
      for (const which of finish) await both[which].confirm();
      assert.equal(rowOf('sam').workos_role, 'member', `${roles}, ${finish}`);
      t.mock.timers.reset();
    }
  }
});

test('a server whose clock is minutes away from the others: nothing old counts as new by it', async (t) => {
  for (const [here, there] of [[0, 2 * MINUTES], [0, -2 * MINUTES], [2 * MINUTES, 0], [-2 * MINUTES, 0]]) {
    let time; // the database's
    const start = async (role) => { await remembered(t, role); time = Date.now(); };
    /** From now on it is this server's clock that counts here */
    const on = (server) => { t.mock.timers.setTime(time + server); store.clock.ahead = -server; };
    const later = (ms, server) => { time += ms; on(server); };
    const listed = (role) => [{ id: 'm-sam-own-org', organizationId: atService().organization_id, status: 'active', role: { slug: role } }];
    const times = () => ['cached_at', 'updatedAt'].map((name) => rowOf('sam')[name].getTime());
    const text = `${here / MINUTES} and ${there / MINUTES} minutes`;

    // An answer from before a role was taken away, on the other server
    await start('admin');
    later(5 * SECONDS, there);
    const askedAt = Date.now();
    later(1 * SECONDS, here);
    let first; // before the service is asked
    putAnswer = () => { first = times(); atService().role = { slug: 'member' }; return Response.json(atService()); };
    assert.equal((await give('member').finally(() => { putAnswer = null; })).status, 200);
    assert.deepEqual([first, times()], [[time, time], [time, time]], text);
    later(1 * SECONDS, there);
    await syncMembershipsToDatabase(SAM, listed('admin'), askedAt);
    later(0, here);
    assert.deepEqual([rowOf('sam').workos_role, await opensAdmin()], ['member', 403], `${text}: taken away`);

    // The same for a membership that is switched off, or was taken out
    const { changePerson, leaveOrganization } = await import('../../src/lib/organization/organizationPeople.js');
    for (const [end, left] of [[() => changePerson(store.db, 'sam', 'own-org', { isOn: false }), 'inactive'], [() => leaveOrganization(store.db, 'sam', 'own-org'), undefined]]) {
      t.mock.timers.reset();
      await start('member');
      later(5 * SECONDS, there);
      const before = Date.now();
      later(1 * SECONDS, here);
      await end();
      later(1 * SECONDS, there);
      await syncMembershipsToDatabase(SAM, listed('member'), before);
      assert.equal(rowOf('sam')?.status, left, text);
    }

    // A role that was given on the other server, and then this one asked and heard that it is a lower one
    t.mock.timers.reset();
    await start('member');
    later(5 * SECONDS, there);
    assert.equal((await give('admin')).status, 200);
    assert.deepEqual(times(), [time, time], text);
    later(5 * SECONDS, here);
    assert.equal(await opensAdmin(), 200, `${text}: given`);
    atService().role = { slug: 'member' };
    await invalidateClaimsCache(SAM);
    for (const more of [0, 1, 3, 10]) {
      later(more * MINUTES, here);
      assert.equal(await opensAdmin(), 403, `${text}: ${more} minutes later`);
    }

    // What a look-up writes, and a role that is taken from the service when somebody is switched on
    for (const isNew of [false, true]) {
      if (isNew) withoutRow();
      else Object.assign(rowOf('sam'), { workos_role: 'admin', updatedAt: LONG_AGO });
      later(0, there);
      const asked = Date.now();
      later(4 * SECONDS, there);
      await syncMembershipsToDatabase(SAM, listed('member'), asked);
      assert.deepEqual(times(), [time - 4 * SECONDS, time], text);
    }
    const at = new Date(time + 1 * SECONDS); // so soon after the look-up that it isn't sure which came first
    later(2 * SECONDS, there);
    for (const [confirmed, role] of [[new Date(at - 4 * SECONDS), 'member'], [at, 'admin']]) {
      await changePerson(store.db, 'sam', 'own-org', { isOn: true, confirmed: { role: 'admin', at: confirmed } });
      assert.deepEqual([rowOf('sam').workos_role, times()[1]], [role, time], text);
    }
    t.mock.timers.reset();
  }
});

test('the database is asked for its time at most once a minute, and again after a failure', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60 * MINUTES });
  const { onDatabaseClock } = await import('../../src/lib/prisma/databaseClock.js');
  let asked = 0;
  const answering = (ahead) => ({ $queryRaw: async () => { asked += 1; if (ahead === null) throw new Error('down'); return [{ now: new Date(Date.now() + ahead) }]; } });
  await assert.rejects(onDatabaseClock(answering(null)), /down/);
  const db = answering(90 * SECONDS);
  const times = await Promise.all([onDatabaseClock(db), onDatabaseClock(db), onDatabaseClock(db, Date.now() - SECONDS)]);
  assert.deepEqual(times.map((time) => time - Date.now()), [90 * SECONDS, 90 * SECONDS, 89 * SECONDS]);
  assert.equal(asked, 2);
  t.mock.timers.tick(59 * SECONDS);
  await onDatabaseClock(db);
  assert.equal(asked, 2);
  t.mock.timers.tick(2 * SECONDS);
  assert.equal(await onDatabaseClock(answering(0)) - Date.now(), 0);
  assert.equal(asked, 3);
  t.mock.timers.tick(61 * SECONDS); // the next test starts anew
});

test('a slow answer about the time is not trusted: the database is asked again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120 * MINUTES });
  const { onDatabaseClock } = await import('../../src/lib/prisma/databaseClock.js');
  let asked = 0;
  // Each answer takes its time before the database reads its clock, and nothing after
  const taking = (...times) => ({ $queryRaw: async () => { t.mock.timers.tick(times[asked]); asked += 1; return [{ now: new Date(Date.now() + 90 * SECONDS) }]; } });
  const offBy = async (db) => { asked = 0; const time = await onDatabaseClock(db); return time - Date.now() - 90 * SECONDS; };
  // The moment that is asked about is the one before the question, so what passed since is taken off
  const wrongBy = async (...times) => (await offBy(taking(...times))) + times.slice(0, asked).reduce((sum, time) => sum + time, 0);
  assert.deepEqual([await wrongBy(500), asked], [250, 1]);
  t.mock.timers.tick(61 * SECONDS);
  assert.deepEqual([await wrongBy(8 * SECONDS, 20), asked], [10, 2], 'a new connection');
  assert.deepEqual([await wrongBy(20), asked], [10, 0], 'kept');
  t.mock.timers.tick(61 * SECONDS);
  assert.deepEqual([await wrongBy(8 * SECONDS, 3 * SECONDS, 6 * SECONDS), asked], [1.5 * SECONDS, 3], 'the best of three');
  assert.deepEqual([await wrongBy(20), asked], [10, 1], 'and that is not kept');
  t.mock.timers.tick(61 * SECONDS); // the next test starts anew
});

test('the refresh is for who is signed in, whatever a cookie says', async () => {
  const { default: refreshUser } = await import('../../src/pages/api/auth/refresh-user.js');
  await people('member', 'member');
  const refresh = async (session) => {
    const res = makeRes();
    await refreshUser({ method: 'POST', url: '/', query: {}, body: {}, cookies: { workos_user_id: 'user_ADA' }, headers: { cookie: `workos_user_id=user_ADA; csrf-token=made-up${session}`, 'x-csrf-token': 'made-up' } }, res);
    return [res.statusCode, res.body?.user?.id];
  };
  assert.deepEqual(await refresh(`; ${SESSION_COOKIE_NAME}=${createSessionToken({ userId: SAM, sessionId: 'made-up' })}`), [200, SAM]);
  assert.deepEqual(await refresh(''), [401, undefined]);
});
