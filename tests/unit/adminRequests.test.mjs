// Run with: node --test tests/unit/adminRequests.test.mjs
// What the routes of an organization's admin read from a request: its people, and who may do what.
// Who may ask, and for whom, is in otherOrganization.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT, SHIFT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = process.env.WORKOS_CLIENT_ID = 'made-up'; // not a real one, and nothing leaves this machine
process.env.STRIPE_SECRET_KEY = 'made-up';
let outside = 0;
globalThis.fetch = async () => { outside += 1; throw new Error('no test reaches the network'); };
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, () => {}); reset(); });

let store;
useAsSharedClient(() => store);
function reset() {
  const tables = twoOrganizations();
  tables.permissions.push({ ...tables.permissions[0], id: 2, key: 'projects:create' });
  tables.system_roles.push({ id: 2, slug: 'trainer', name: 'Trainer', hierarchyLevel: 3, isActive: true });
  store = createSchemaDb(tables);
}
const routes = Object.fromEntries(await Promise.all(['roles/[id]/permissions', 'users/[id]/permissions', 'users/[id]/app-role', 'users/[id]/index', 'users/[id]/role', 'users/index', 'users/invite']
  .map(async (path) => [path, (await import(`../../src/pages/api/admin/${path}.js`)).default])));
const call = async (path, method, { query, body } = {}) => {
  const { statusCode, body: answer } = await callRoute(routes[path], method, { query, body, orgContext: OWN_CONTEXT });
  return [statusCode, answer];
};
const errorOf = async (...asked) => { const [status, { error }] = await call(...asked); return [status, error]; };
const PERSON = 'own-user-2';

// What is kept is only what differs from the default: nothing else is allowed by it here
for (const [path, table, query] of [['roles/[id]/permissions', 'organization_role_overrides', { id: '1' }], ['users/[id]/permissions', 'user_permission_overrides', { id: PERSON }]]) {
  const kept = () => store.tables[table].filter(({ organizationId }) => organizationId === OWN_CONTEXT.organizationId).map(({ permissionId, isEnabled }) => [permissionId, isEnabled]).sort();

  test(`${path}: one permission, or a list of them`, async () => {
    const foreign = structuredClone(store.tables[table].filter(({ organizationId }) => organizationId !== OWN_CONTEXT.organizationId));
    assert.equal((await call(path, 'PUT', { query, body: { permissionId: 2, isEnabled: true } }))[0], 200);
    assert.deepEqual(kept(), [[1, true], [2, true]]);
    const [status, { results }] = await call(path, 'PUT', { query, body: { overrides: [{ permissionId: '2', isEnabled: false }, { permissionId: 999, isEnabled: true }] } });
    assert.deepEqual([status, results.map(({ action, error }) => action ?? error), kept()], [200, ['removed', 'Permission not found'], [[1, true]]]);
    assert.deepEqual(await call(path, 'PUT', { query, body: { overrides: [] } }), [200, { success: true, message: 'Updated 0 permission overrides', results: [] }]);
    assert.deepEqual(store.tables[table].filter(({ organizationId }) => organizationId !== OWN_CONTEXT.organizationId), foreign);
  });

  test(`${path}: what can't be read changes nothing`, async () => {
    const before = structuredClone(store.tables[table]);
    for (const [body, error] of [
      [{}, 'Missing required fields: permissionId and isEnabled'],
      [{ permissionId: 2 }, 'Missing required fields: permissionId and isEnabled'],
      [{ isEnabled: true }, 'Missing required fields: permissionId and isEnabled'],
      [{ permissionId: 2, isEnabled: 'perhaps' }, 'Whether it is allowed isn\'t a yes or a no'],
      [{ permissionId: 'x', isEnabled: true }, 'The permission\'s number isn\'t a number'],
      [{ overrides: 'all' }, 'The list of permissions can\'t be read'],
      [{ overrides: [{ permissionId: 2, isEnabled: true }, { permissionId: 1 }] }, 'The list of permissions can\'t be read: a permission can\'t be read: Whether it is allowed is missing']
    ]) assert.deepEqual(await errorOf(path, 'PUT', { query, body }), [400, error]);
    assert.deepEqual(store.tables[table], before);
  });
}

test('a role is asked for with a number that is one', async () => {
  for (const method of ['GET', 'PUT']) {
    const asked = (id) => errorOf('roles/[id]/permissions', method, { query: { id }, body: { permissionId: 2, isEnabled: true } });
    assert.deepEqual([await asked('1x'), await asked('999')], [[400, 'The role\'s number isn\'t a number'], [404, 'Role not found']]);
  }
});

test('the role in the app: another one, one that isn\'t there, and none', async () => {
  const roles = () => store.tables.user_role_assignments.filter(({ userId }) => userId === PERSON).map(({ roleId }) => roleId);
  const give = (body) => call('users/[id]/app-role', 'PUT', { query: { id: PERSON }, body });
  assert.deepEqual([(await give({ roleId: '2' }))[0], roles()], [200, [2]]);
  assert.deepEqual([await give({ roleId: 999 }), roles()], [[400, { error: 'Invalid role ID' }], [2]]);
  assert.deepEqual([(await give({ roleId: '1x' }))[0], roles()], [400, [2]]);
  assert.deepEqual([(await give({ roleId: null }))[0], roles()], [200, []]);
});

test('a person: what isn\'t sent stays, an emptied name is kept empty, and words switch nobody off', async () => {
  const row = () => store.tables.user.find(({ id }) => id === PERSON);
  const before = { ...row() };
  const save = (body) => call('users/[id]/index', 'PUT', { query: { id: PERSON }, body });
  assert.equal((await save({ lastName: '' }))[0], 200);
  assert.deepEqual([row().firstName, row().lastName, row().name, row().sub_organizationId, row().isActive], [before.firstName, '', before.name, before.sub_organizationId, true]);
  assert.deepEqual([(await save({ sub_organizationId: '1002' }))[0], row().sub_organizationId], [200, 1002], 'a number that is sent as a text is one');
  assert.deepEqual([(await save({ sub_organizationId: null }))[0], row().sub_organizationId], [200, null]);
  for (const isActive of ['false', 0, 'no', []]) assert.deepEqual([(await save({ isActive }))[0], row().isActive], [400, true]);
  assert.deepEqual(await errorOf('users/[id]/role', 'PUT', { query: { id: PERSON } }), [400, 'The role is missing']);
});

test('the list of people: a page of a size that the screen offers', async () => {
  const ids = (answer) => answer[1].users.map(({ id }) => id);
  const ask = (query) => call('users/index', 'GET', { query });
  const all = await ask({});
  assert.deepEqual([all[0], all[1].pagination.page, all[1].pagination.limit, ids(all).includes(PERSON)], [200, 1, 25, true]);
  const pages = [await ask({ page: '1', limit: '1', search: '' }), await ask({ page: '2', limit: '1' })];
  assert.deepEqual([...ids(pages[0]), ...ids(pages[1])], ids(all).slice(0, 2));
  assert.equal(pages[1][1].pagination.totalPages, all[1].pagination.total);
  for (const query of [{ page: '0' }, { limit: '101' }, { limit: 'all' }, { isActive: 'perhaps' }]) assert.equal((await ask(query))[0], 400, JSON.stringify(query));
  store.tables.user.find(({ id }) => id === PERSON).sub_organizationId = 1002;
  assert.deepEqual([ids(await ask({ subOrgId: '1002' })), ids(await ask({ subOrgId: '1001' })).includes(PERSON)], [[PERSON], false]);
});

test('the list of people by their role: over all pages, and the total says how many', async () => {
  const { tables } = store;
  const [one] = tables.user.filter(({ id }) => id === PERSON);
  const membership = tables.organization_memberships.find(({ organizationId }) => organizationId === OWN_CONTEXT.organizationId);
  tables.organization_memberships = tables.organization_memberships.filter(({ organizationId }) => organizationId !== OWN_CONTEXT.organizationId);
  tables.user_role_assignments = [];
  tables.user = tables.user.filter(({ id }) => id.startsWith('foreign'));
  // Twelve people, all made at one moment: every third is an admin, number 12 has no membership stored
  for (let n = 1; n <= 12; n += 1) {
    const id = `own-${String(n).padStart(2, '0')}`;
    tables.user.push({ ...one, id, email: `${id}@example.test`, username: id, workos_user_id: null, sub_organizationId: 1001, createdAt: new Date(0) });
    if (n < 12) tables.organization_memberships.push({ ...membership, id: `m-${id}`, workos_membership_id: `at-${id}`, userId: id, workos_role: n % 3 === 0 ? 'Admin' : 'member', status: 'active' });
    if (n > 6) tables.user_role_assignments.push({ id: n, userId: id, roleId: n === 7 ? 1 : 2, organizationId: OWN_CONTEXT.organizationId, assignedBy: 'x', isActive: n !== 8 });
  }
  // What they are elsewhere doesn't count here
  tables.organization_memberships.push({ ...membership, id: 'm-x', workos_membership_id: 'at-x', userId: 'own-01', organizationId: 'foreign-org', workos_role: 'owner' });
  tables.user_role_assignments.push({ id: 99, userId: 'own-01', roleId: 2, organizationId: 'foreign-org', assignedBy: 'x', isActive: true });
  const people = async (query) => {
    const pages = [];
    let pagination;
    do {
      const [status, body] = await call('users/index', 'GET', { query: { limit: '2', page: String(pages.length + 1), ...query } });
      assert.equal(status, 200);
      pages.push(body.users.map(({ id }) => Number(id.slice(4))));
      pagination = body.pagination;
    } while (pages.length < pagination.totalPages);
    assert.ok(pages.slice(0, -1).every((page) => page.length === 2), 'every page is full but the last');
    assert.equal(pagination.total, pages.flat().length);
    return pages.flat();
  };
  assert.deepEqual(await people({ role: 'admin' }), [3, 6, 9]);
  assert.deepEqual(await people({ role: 'member' }), [1, 2, 4, 5, 7, 8, 10, 11, 12]);
  assert.deepEqual(await people({ role: 'owner' }), []);
  assert.deepEqual(await people({ appRole: 'trainer' }), [9, 10, 11, 12]);
  assert.deepEqual(await people({ appRole: 'Manager' }), [7]);
  assert.deepEqual(await people({ appRole: 'trainer', role: 'admin' }), [9]);
  assert.deepEqual(await people({ search: 'own-1', role: 'member' }), [10, 11, 12]);
});

test('the list of people of one sub-organization: one that isn\'t the organization\'s own chooses nothing', async () => {
  const { tables } = store;
  // Of this organization by their membership, and placed in another organization's sub-organization
  const person = tables.user.find(({ id }) => id === PERSON);
  const foreign = OWN_CONTEXT.subOrganizationIds[0] + SHIFT;
  tables.user.push({ ...person, id: 'own-away', email: 'away@example.test', username: 'away', workos_user_id: null, sub_organizationId: foreign }, { ...person, id: 'own-second', email: 'second@example.test', username: 'second', workos_user_id: null, sub_organizationId: 1002 });
  const membership = tables.organization_memberships.find(({ organizationId }) => organizationId === OWN_CONTEXT.organizationId);
  for (const id of ['own-away', 'own-second']) tables.organization_memberships.push({ ...membership, id: `m-${id}`, workos_membership_id: `at-${id}`, userId: id });
  const listed = async (query) => (await call('users/index', 'GET', { query }))[1].users.map(({ id }) => id).sort();
  const all = await listed({});
  assert.ok(['own-away', 'own-second', PERSON].every((id) => all.includes(id)));
  assert.deepEqual(await listed({ subOrgId: '1002' }), ['own-second']);
  assert.deepEqual(await listed({ subOrgId: String(foreign) }), all, 'so nobody learns who is placed there');
});

test('an invitation: a role that is sent empty isn\'t "member"', async () => {
  const invite = (body) => errorOf('users/invite', 'POST', { body: { email: 'new@example.test', ...body } });
  assert.match((await invite({ role: '' }))[1], /^Invalid role/);
  assert.deepEqual(await invite({ email: ' ' }), [400, 'Email is required']);
  assert.deepEqual(await invite({ sub_organizationId: 9999 }), [400, 'Sub-organization does not belong to your organization']);
});

test('a plan is one of the three, paid by the month or the year: anything else reaches nobody', async () => {
  const before = structuredClone(store.tables);
  outside = 0;
  for (const name of ['checkout', 'change-plan']) {
    const { default: route } = await import(`../../src/pages/api/subscriptions/${name}.js`);
    const ask = async (body) => { const { statusCode, body: answer } = await callRoute(route, 'POST', { body, orgContext: OWN_CONTEXT }); return [statusCode, answer.error]; };
    assert.deepEqual(await ask({ interval: 'monthly' }), [400, 'The plan is missing'], name);
    assert.deepEqual(await ask({ planId: 'free' }), [400, 'The plan isn\'t one of: essential, professional, enterprise'], name);
    assert.deepEqual(await ask({ planId: 'professional', interval: 'daily' }), [400, 'The billing period isn\'t one of: monthly, annual'], name);
  }
  const { default: checkout } = await import('../../src/pages/api/subscriptions/checkout.js');
  for (const interval of ['', null]) {
    const { statusCode, body } = await callRoute(checkout, 'POST', { body: { planId: 'professional', interval }, orgContext: OWN_CONTEXT });
    assert.deepEqual([statusCode, body.error], [400, 'The billing period is missing'], 'not monthly by itself');
  }
  assert.deepEqual([store.tables, outside], [before, 0]);
});

test('the first steps of an organization: what can\'t be read makes nothing', async () => {
  const before = structuredClone(store.tables);
  const { default: complete } = await import('../../src/pages/api/onboarding/complete.js');
  const { default: invitations } = await import('../../src/pages/api/onboarding/invitations.js');
  const errorFor = async (route, body) => { const { statusCode, body: answer } = await callRoute(route, 'POST', { body, orgContext: OWN_CONTEXT }); return [statusCode, answer.error]; };
  for (const body of [{}, { organizationName: '' }, { organizationName: null }]) assert.deepEqual(await errorFor(complete, body), [400, 'The name of the organization is missing']);
  assert.deepEqual(await errorFor(complete, { organizationName: { x: 1 } }), [400, 'The name of the organization can\'t be read']);
  assert.equal((await errorFor(complete, { organizationName: 'N', isIndividual: 'perhaps' }))[0], 400);
  for (const teamInvites of ['all', [5], [{ email: ['x'] }]]) assert.equal((await errorFor(invitations, { teamInvites }))[0], 400, JSON.stringify(teamInvites));
  for (const body of [{}, { teamInvites: null }, { teamInvites: [{ email: '', role: 'member' }] }]) assert.deepEqual((await callRoute(invitations, 'POST', { body, orgContext: OWN_CONTEXT })).body, { left: 0 }, 'an empty line isn\'t wrong');
  assert.deepEqual(store.tables, before);
});
