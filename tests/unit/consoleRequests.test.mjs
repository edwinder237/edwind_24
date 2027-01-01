// Run with: node --test tests/unit/consoleRequests.test.mjs
// What the routes of the owner console read from a request. Who may ask is the scope's: platform.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = process.env.WORKOS_CLIENT_ID = process.env.STRIPE_SECRET_KEY = 'made-up'; // not a real one, and nothing leaves this machine
let asked = [];
globalThis.fetch = async (url) => { asked.push(String(url?.url ?? url)); throw new Error('no test reaches the network'); };
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, () => {}); reset(); });

let store;
useAsSharedClient(() => store);
function reset() {
  asked = [];
  const tables = twoOrganizations();
  tables.permissions.push({ ...tables.permissions[0], id: 2, key: 'projects:create' });
  tables.role_permissions = [{ id: 1, roleId: 1, permissionId: 1 }];
  tables.usage_logs = [1, 2, 3].map((day) => ({ id: `log-${day}`, provider: day === 3 ? 'maps' : 'gemini', action: 'x', success: day !== 2, organizationId: day === 1 ? 'own-org' : 'foreign-org', createdAt: new Date(`2026-12-0${day}T12:00:00Z`) }));
  store = createSchemaDb(tables);
  // The numbers per state and plan, which the database here can't group
  const { db } = store;
  store.db = new Proxy(db, { get: (_, name) => (name === 'subscriptions' ? new Proxy(db[name], { get: (table, what) => (what === 'groupBy' ? async () => [] : table[what]) }) : db[name]) });
}
const routes = Object.fromEntries(await Promise.all(['organizations', 'organizations/[id]/index', 'organizations/[id]/change-plan', 'organizations/[id]/status', 'organizations/[id]/users/[userId]', 'role-permissions', 'subscription-limits', 'subscriptions', 'usage/logs']
  .map(async (path) => [path, (await import(`../../src/pages/api/internal/${path}.js`)).default])));
async function call(path, method, { query = {}, body = {} } = {}) {
  const res = makeRes();
  try {
    await routes[path][method]({ method, url: '/', query, body, headers: {}, cookies: {}, platformAdmin: { userId: 'the-owner', accountId: 'the-owner' } }, res);
  } catch (error) {
    if (typeof error?.statusCode !== 'number') throw error;
    return [error.statusCode, { error: error.message }];
  }
  return [res.statusCode, res.body];
}
const errorOf = async (...asks) => { const [status, { error }] = await call(...asks); return [status, error]; };
const ORG = 'foreign-org';
const PERSON = 'foreign-user-2';
const row = (table, id) => store.tables[table].find((one) => one.id === id);

test('words don\'t switch an organization off, and a name doesn\'t delete it unless it is the right one', async () => {
  const before = structuredClone(store.tables);
  const status = (body) => errorOf('organizations/[id]/status', 'PUT', { query: { id: ORG }, body });
  for (const isActive of ['false', 0, 'no', []]) assert.deepEqual(await status({ isActive }), [400, 'Whether the organization is on isn\'t one of: true, false'], JSON.stringify(isActive));
  for (const body of [{}, { isActive: null }, { finish: true }]) assert.deepEqual(await status(body), [400, 'Whether the organization is on is missing']);
  assert.equal((await status({ isActive: false, finish: 'true' }))[0], 400);
  const remove = (body) => errorOf('organizations/[id]/index', 'DELETE', { query: { id: ORG }, body });
  for (const body of [{}, { confirmTitle: '' }, { confirmTitle: 'Another' }, { confirmTitle: `${row('organizations', ORG).title} ` }]) assert.deepEqual(await remove(body), [400, 'Confirmation required']);
  assert.equal((await remove({ confirmTitle: ['x'] }))[0], 400);
  assert.deepEqual([store.tables.organizations, store.tables.user, asked], [before.organizations, before.user, []]);
});

test('a person: what isn\'t sent stays, an emptied name is kept empty, and words switch nobody off', async () => {
  const before = { ...row('user', PERSON) };
  const save = (body) => call('organizations/[id]/users/[userId]', 'PUT', { query: { id: ORG, userId: PERSON }, body });
  assert.equal((await save({ lastName: '' }))[0], 200);
  const after = row('user', PERSON);
  assert.deepEqual([after.firstName, after.lastName, after.isActive, after.sub_organizationId], [before.firstName, '', before.isActive, before.sub_organizationId]);
  for (const isActive of ['false', 0, []]) assert.deepEqual([(await save({ isActive }))[0], row('user', PERSON).isActive], [400, before.isActive]);
  assert.equal((await save({ isActive: null }))[0], 200);
  assert.equal(row('user', PERSON).isActive, before.isActive, 'sent empty is no answer');
  assert.deepEqual(await errorOf('organizations/[id]/users/[userId]', 'PUT', { query: { id: ORG, userId: PERSON }, body: { sub_organizationId: 'x' } }), [400, 'The sub-organization\'s number isn\'t a number']);
});

test('the default permissions of a role: one, a list, and what can\'t be read', async () => {
  const kept = () => store.tables.role_permissions.filter(({ roleId }) => roleId === 1).map(({ permissionId }) => permissionId).sort();
  const save = (body) => call('role-permissions', 'PUT', { body: { roleId: 1, ...body } });
  assert.deepEqual([(await save({ permissionId: 2, isEnabled: true }))[0], kept()], [200, [1, 2]]);
  assert.deepEqual([(await save({ updates: [{ permissionId: 1, isEnabled: false }, { permissionId: '2', isEnabled: true }] }))[0], kept()], [200, [2]]);
  for (const body of [{}, { permissionId: 1 }, { permissionId: 1, isEnabled: 'perhaps' }, { updates: 'all' }, { updates: [{ permissionId: 2, isEnabled: false }, { permissionId: 1 }] }, { roleId: null, permissionId: 2, isEnabled: false }]) {
    assert.deepEqual([(await save(body))[0], kept()], [400, [2]], JSON.stringify(body));
  }
  assert.equal((await call('role-permissions', 'GET', { query: { roleId: '1' } }))[1].totalEnabled, 1);
  assert.equal((await call('role-permissions', 'GET'))[1].roles.length, 1);
  assert.deepEqual(await errorOf('role-permissions', 'GET', { query: { roleId: '1x' } }), [400, 'The role\'s number isn\'t a number']);
});

test('a plan is one of the three, and its limits are numbers', async () => {
  const before = structuredClone(store.tables.subscription_plans);
  const save = (body) => errorOf('subscription-limits', 'PUT', { body });
  assert.deepEqual(await save({ resourceLimits: { projects: 1 } }), [400, 'The plan is missing']);
  for (const body of [{ planId: 'free' }, { planId: 'essential', resourceLimits: { projects: '5' } }, { planId: 'essential', resourceLimits: { projects: -2 } }, { planId: 'essential', resourceLimits: { other: 1 } }, { planId: 'essential', features: 'all' }, { planId: 'essential', features: ['no such thing'] }]) {
    assert.equal((await save(body))[0], 400, JSON.stringify(body));
  }
  assert.deepEqual(store.tables.subscription_plans, before);
  for (const body of [{}, { planId: 'free' }, { planId: 'essential', interval: 'daily' }]) assert.equal((await call('organizations/[id]/change-plan', 'PUT', { query: { id: ORG }, body }))[0], 400, JSON.stringify(body));
  assert.deepEqual(asked, []);
});

test('the lists: a page of a size that the screen offers, in an order that it knows', async () => {
  for (const [path, list] of [['organizations', 'organizations'], ['subscriptions', 'subscriptions'], ['usage/logs', 'logs']]) {
    const ask = (query) => call(path, 'GET', { query });
    const all = (await ask({}))[1];
    assert.ok(all[list].length > 1, path);
    const second = (await ask({ page: '2', limit: '1' }))[1];
    assert.deepEqual([second[list].map(({ id }) => id), second.pagination.page, second.pagination.limit, second.pagination.totalPages], [[all[list][1].id], 2, 1, all[list].length], path);
    for (const query of [{ page: '0' }, { limit: '0' }, { limit: '101' }, { page: 'x' }]) assert.equal((await ask(query))[0], 400, `${path} ${JSON.stringify(query)}`);
  }
  const titles = async (query) => (await call('organizations', 'GET', { query }))[1].organizations.map(({ name, title }) => name ?? title);
  const sorted = await titles({ sortBy: 'title', sortOrder: 'asc' });
  assert.deepEqual([sorted, await titles({ sortBy: 'title', sortOrder: 'desc' })], [[...sorted].sort(), [...sorted].sort().reverse()]);
  for (const sortBy of ['plan', 'subOrganizations', 'members', 'projects', 'courses', 'lastActiveAt']) assert.equal((await titles({ sortBy })).length, sorted.length, sortBy);
  for (const query of [{ sortBy: 'info' }, { sortOrder: 'up' }, { countRoles: 'perhaps' }]) assert.equal((await call('organizations', 'GET', { query }))[0], 400);
});

test('the records of use: of some days, a provider, an organization, and only those that worked', async () => {
  const ids = async (query) => (await call('usage/logs', 'GET', { query }))[1].logs.map(({ id }) => id).sort();
  assert.deepEqual(await ids({ startDate: '2026-12-02', endDate: '2026-12-02T23:59:59.999Z' }), ['log-2']);
  assert.deepEqual(await ids({ provider: 'maps' }), ['log-3']);
  assert.deepEqual(await ids({ organizationId: 'own-org' }), ['log-1']);
  assert.deepEqual([await ids({ success: 'true' }), await ids({ success: 'false' }), await ids({ success: '' })], [['log-1', 'log-3'], ['log-2'], ['log-1', 'log-2', 'log-3']]);
  assert.deepEqual(await errorOf('usage/logs', 'GET', { query: { startDate: 'yesterday' } }), [400, 'The first day can\'t be read']);
});
