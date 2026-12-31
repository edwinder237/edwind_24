// Run with: node --test tests/unit/roleNow.test.mjs
// A role or a membership that was taken away counts at the next request, also for somebody whose session
// was open and whose memberships are still kept in memory. And nobody loses one because our own row says
// something else than the sign-in service: one test for each way that can be. The real routes behind the
// real checks; only the sign-in service is a stand-in, which answers in pages of 10 as the real one does.
import test from 'node:test';
import assert from 'node:assert/strict';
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
let service; // the memberships that the sign-in service knows
globalThis.fetch = async (request, { method = 'GET', body } = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  const [, id] = pathname.match(/\/organization_memberships\/(.+)$/) ?? [];
  if (id && method === 'PUT') {
    const one = service.find((membership) => membership.id === id);
    one.role = { slug: JSON.parse(body).role_slug };
    return Response.json(one);
  }
  if (/\/users\/[^/]+$/.test(pathname)) return Response.json({ object: 'user', id: pathname.split('/').at(-1), email: 'sam@two.test', email_verified: true });
  if (!pathname.endsWith('/organization_memberships')) throw new Error(`no test reaches the network: ${pathname}`);
  const all = service.filter((one) => one.user_id === searchParams.get('user_id'));
  const data = all.slice(0, Number(searchParams.get('limit') ?? 10));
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
const row = (userId, organizationId, role) => ({ id: `row-${userId}-${organizationId}`, userId, organizationId, workos_membership_id: `m-${userId}-${organizationId}`, workos_role: role, status: 'active', updatedAt: LONG_AGO });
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

async function call(handler, id, { method = 'GET', body = {}, query = {}, selected = 'own-org' } = {}) {
  const res = makeRes();
  const cookie = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: id, sessionId: 'made-up' })}`, 'csrf-token=made-up', `edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`].join('; ');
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
  assert.equal(await opensAdmin(), 401);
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
