// Run with: node --test tests/unit/adminCache.test.mjs
// The admin's users and roles in the shared cache (store/api/adminApi.js), on the real store. After a change,
// what shows is what the server answers: the change names the list, the user or the role it changed. A change
// to a role or to permissions also asks for the signed-in person again, quietly, so their own permissions follow
// without a reload. A refusal shows the route's own words. Only stand-ins answer here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let refuse = null; // { name, status, body }: the next request of that name is refused
let sent = [];
let person = { id: 'person-1', permissions: ['made-up:read'] };
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  sent.push(`${method} ${name}${url.search}`);
  if (refuse?.name === name && method !== 'GET') { const { status, body } = refuse; refuse = null; return Response.json(body, { status }); }
  if (name === 'user') return Response.json(person);
  if (name === 'admin/users') return Response.json({ users: [{ id: 'u-1' }], pagination: { total: 1 } });
  if (name === 'admin/roles') return Response.json({ roles: [{ id: 3 }] });
  if (name === 'organization/sub-organizations') return Response.json({ subOrganizations: [{ id: 1001 }], limits: { current: 1, max: 2 } });
  if (name === 'organization/get-organization') return Response.json({ organization: { id: 'org-1' } });
  if (name === 'subscriptions') return Response.json({ subscription: { planId: 'essential' }, usage: { sub_organizations: 1 } });
  if (method === 'PUT' && name.endsWith('/permissions')) person = { ...person, permissions: ['made-up:read', 'made-up:write'] };
  return Response.json({ success: true, message: 'Made-up answer', permissionsByCategory: {} });
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('the admin users and roles', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const admin = await load('store/api/adminApi.js');
  const { refusalOf } = await load('store/api/organizationApi.js');
  const { fetchUser } = await load('store/reducers/user.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const api = admin.adminApi.endpoints;
  const open = async () => {
    store.dispatch(projectApi.util.resetApiState());
    person = { id: 'person-1', permissions: ['made-up:read'] };
    store.dispatch(fetchUser.fulfilled(person, 'signed in'));
    const held = [
      api.getAdminUsers.initiate({ page: '1', limit: '25', search: '', isActive: 'true', role: undefined }),
      api.getAdminRoles.initiate(), api.getSubOrganizations.initiate(),
      api.getUserPermissions.initiate('u-1'), api.getUserPermissions.initiate('u-2'), api.getAdminRolePermissions.initiate(3)
    ].map((question) => store.dispatch(question));
    await rest();
    sent = [];
    return held;
  };
  const asked = () => sent.filter((call) => call.startsWith('GET ')).map((call) => call.slice(4)).sort();

  await t.test('the users question: what is undefined is left out, the search is sent even empty', async () => {
    store.dispatch(projectApi.util.resetApiState());
    sent = [];
    const question = store.dispatch(api.getAdminUsers.initiate({ page: '1', limit: '25', search: '', isActive: undefined, role: 'admin' }));
    await rest();
    assert.deepEqual(sent, ['GET admin/users?page=1&limit=25&search=&role=admin']);
    question.unsubscribe();
  });

  await t.test('each change asks again what it changed, and the person when it touches a role or permissions', async () => {
    const changes = {
      "a user's permission": [api.saveUserPermissions.initiate({ userId: 'u-1', permissionId: 9, isEnabled: true }), ['admin/users/u-1/permissions', 'user']],
      "a role's permission": [api.saveRolePermissions.initiate({ roleId: 3, permissionId: 9, isEnabled: true }),
        ['admin/roles', 'admin/roles/3/permissions', 'admin/users/u-1/permissions', 'admin/users/u-2/permissions', 'user']],
      'name, sub-organization, active': [api.updateUser.initiate({ userId: 'u-1', isActive: false }), ['admin/users?page=1&limit=25&search=&isActive=true', 'user']],
      'role': [api.changeUserRole.initiate({ userId: 'u-1', role: 'admin' }), ['admin/users/u-1/permissions', 'admin/users?page=1&limit=25&search=&isActive=true', 'user']],
      'application role': [api.changeUserAppRole.initiate({ userId: 'u-1', roleId: 3 }), ['admin/users/u-1/permissions', 'admin/users?page=1&limit=25&search=&isActive=true', 'user']],
      'invitation': [api.inviteUser.initiate({ email: 'someone@example.test' }), ['admin/users?page=1&limit=25&search=&isActive=true']]
    };
    for (const [change, [question, again]] of Object.entries(changes)) {
      const held = await open();
      await store.dispatch(question).unwrap();
      await rest();
      assert.deepEqual(asked(), [...again].sort(), change);
      held.forEach((one) => one.unsubscribe());
    }
  });

  await t.test("the signed-in person's own permissions follow a change, quietly", async () => {
    const held = await open();
    const loading = [];
    const stop = store.subscribe(() => { loading.push(store.getState().user.isLoading); });
    await store.dispatch(api.saveUserPermissions.initiate({ userId: 'person-1', permissionId: 9, isEnabled: true })).unwrap();
    await rest();
    stop();
    assert.deepEqual(store.getState().user.user.permissions, ['made-up:read', 'made-up:write']);
    assert.ok(!loading.includes(true), 'the page never shows its loader for it');
    held.forEach((one) => one.unsubscribe());
  });

  await t.test('a refused change: its own words, and nothing is asked again', async () => {
    const held = await open();
    refuse = { name: 'admin/users/u-1/role', status: 403, body: { error: 'Made-up refusal: an admin cannot change their own role' } };
    const { error } = await store.dispatch(api.changeUserRole.initiate({ userId: 'u-1', role: 'member' }));
    assert.equal(refusalOf(error, 'Failed to update role'), 'Made-up refusal: an admin cannot change their own role');
    await rest();
    assert.deepEqual(asked(), [], 'a refused change asks nothing again: the page keeps what it shows, as before');
    refuse = { name: 'admin/roles/3/permissions', status: 500, body: { error: 'Internal server error', code: 'INTERNAL_ERROR' } };
    const second = await store.dispatch(api.saveRolePermissions.initiate({ roleId: 3, permissionId: 9, isEnabled: false }));
    assert.equal(refusalOf(second.error, 'Failed to update permission'), 'Failed to update permission');
    held.forEach((one) => one.unsubscribe());
  });

  await t.test('a sub-organisation: its list, the organisation, the plan usage and the header follow a saved change', async () => {
    const org = await load('store/api/organizationApi.js');
    const { planDialog } = await load('utils/planLimits.js');
    const opened = [];
    planDialog.open = async (refusal) => { opened.push(refusal.error); };
    for (const [change, question] of Object.entries({
      created: api.createSubOrganization.initiate({ title: 'Made-up branch' }),
      renamed: api.updateSubOrganization.initiate({ id: 1001, title: 'Made-up branch, renamed' }),
      deleted: api.deleteSubOrganization.initiate(1001)
    })) {
      store.dispatch(projectApi.util.resetApiState());
      const held = [api.getSubOrganizations.initiate(), org.organizationApi.endpoints.getOrganization.initiate(), org.organizationApi.endpoints.getSubscription.initiate()].map((one) => store.dispatch(one));
      await rest();
      sent = [];
      await store.dispatch(question).unwrap();
      await rest();
      assert.deepEqual(asked(), ['organization/get-organization', 'organization/sub-organizations', 'subscriptions', 'user'], change);
      held.forEach((one) => one.unsubscribe());
    }
    // Over the plan's limit: the plan dialog says it, once, and nothing is asked again
    sent = [];
    refuse = { name: 'organization/sub-organizations/create', status: 403, body: { error: 'Resource limit exceeded', message: 'Made-up: the plan allows 2' } };
    const { error } = await store.dispatch(api.createSubOrganization.initiate({ title: 'One too many' }));
    await rest();
    assert.deepEqual(opened, ['Resource limit exceeded'], 'the plan dialog opens');
    assert.equal(error.data._limitHandled, true, 'so the card does not say it a second time');
    assert.deepEqual(asked(), []);
  });
});
