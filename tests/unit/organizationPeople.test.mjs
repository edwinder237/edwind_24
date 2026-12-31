// Run with: node --test tests/unit/organizationPeople.test.mjs
// Who is switched off with an organization, who is deleted with it, and who stays because they
// also belong to another one. In memory: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { outcome, whenDeletedLines, whenOffLines } from '../../src/lib/organization/peopleWords.js';

register('../helpers/routeLoader.mjs', import.meta.url);
const accountOf = (name) => `user_${name.padEnd(12, '0')}`;
Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'made_up', PLATFORM_ADMIN_USER_IDS: accountOf('admin') });
// A cache of the app cleans up on a timer, which would keep this file running after its last test
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
let deletedAccounts;
globalThis.fetch = async (url, { method } = {}) => {
  const account = String(url).match(/\/users\/(\w+)$/)?.[1];
  if (method === 'DELETE' && account) deletedAccounts.push(account);
  return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ object: 'list', data: [], list_metadata: {} });
};

let store;
useAsSharedClient(() => store);
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { default: peopleRoute } = await import('../../src/pages/api/internal/organizations/[id]/people.js');
const { default: statusRoute } = await import('../../src/pages/api/internal/organizations/[id]/status.js');
const { default: organizationRoute } = await import('../../src/pages/api/internal/organizations/[id]/index.js');
Object.assign(getStripe().customers, { search: async () => ({ data: [] }) });
Object.assign(getStripe().checkout.sessions, { list: async () => ({ data: [] }) });

/** name: [memberships as "organization role? status?", sub-organization, what is different] */
const PEOPLE = {
  only: [['a member'], 1],
  both: [['a member', 'b member'], 1],
  both2: [['b member', 'a member'], 2],
  pending: [['a member', 'b member pending'], 1],
  placed: [['a member'], 2],
  ended: [['a member', 'b member inactive'], 1],
  withOff: [['a member', 'c member'], 1],
  withDeleted: [['a member', 'd member'], 1],
  admin: [['a admin'], 1],
  off: [['a member'], 1, { isActive: false }],
  gone: [['a member'], 1, { deletedAt: new Date(), isActive: false }],
  invited: [[], 1, { isActive: false, workos_user_id: null }],
  stranger: [['b member'], 2]
};

function setup({ people = PEOPLE, places = [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']] } = {}) {
  deletedAccounts = [];
  const organization = (id, extra) => ({ id, title: `Company ${id}`, status: 'active', info: { mine: 1 }, workos_org_id: `org_${id}`, ...extra });
  const names = Object.keys(people);
  store = createSchemaDb({
    organizations: [organization('a'), organization('b', { status: null }), organization('c', { status: 'inactive' }), organization('d', { deletedAt: new Date() })],
    sub_organizations: places.map(([id, organizationId]) => ({ id, title: `Place ${id}`, organizationId })),
    user: names.map((name) => ({ id: name, name, email: `${name}@example.test`, firstName: name, lastName: 'x', workos_user_id: accountOf(name), isActive: true, info: { kept: name }, sub_organizationId: people[name][1], ...people[name][2] })),
    organization_memberships: names.flatMap((name) => people[name][0].map((text, i) => {
      const [organizationId, workos_role, status = 'active'] = text.split(' ');
      return { id: `${name}-${organizationId}`, userId: name, organizationId, workos_membership_id: `om_${name}_${organizationId}`, workos_role, status, createdAt: new Date(i) };
    })),
    system_roles: [{ id: 1, slug: 'manager', name: 'Manager', hierarchyLevel: 2 }],
    permissions: [{ id: 1, key: 'x', name: 'x', resource: 'x', action: 'x', category: 'x' }],
    user_role_assignments: ['a', 'b'].map((organizationId, i) => ({ id: i + 1, userId: 'both', roleId: 1, organizationId, assignedBy: 'x' })),
    user_permission_overrides: ['a', 'b'].map((organizationId, i) => ({ id: i + 1, userId: 'both', permissionId: 1, isEnabled: true, organizationId, updatedBy: 'x' })),
    subscriptions: []
  });
}
const row = (name) => store.tables.user.find(({ id }) => id === name);
const membershipsOf = (name) => store.tables.organization_memberships.filter(({ userId }) => userId === name).map(({ organizationId }) => organizationId);

async function call(route, method, id, body = {}) {
  const res = makeRes();
  const { log, error } = console;
  Object.assign(console, { log() {}, error() {} });
  try {
    await route[method]({ method, query: { id }, body, headers: {}, platformAdmin: { userId: accountOf('admin'), accountId: 'caller' } }, res);
  } finally {
    Object.assign(console, { log, error });
  }
  return { status: res.statusCode, body: res.body };
}
const switchOff = (id) => call(statusRoute, 'PUT', id, { isActive: false });
const remove = (id) => call(organizationRoute, 'DELETE', id, { confirmTitle: `Company ${id}` });

test('before the click: how many go and how many stay, and why', async () => {
  setup();
  const { status, body } = await call(peopleRoute, 'GET', 'a');
  assert.equal(status, 200);
  assert.deepEqual(body, { whenOff: { go: 5, elsewhere: 3, platformAdmins: 1 }, whenDeleted: { go: 5, elsewhere: 4, platformAdmins: 1 } });
  assert.equal((await call(peopleRoute, 'GET', 'nope')).status, 404);
});

test('switching off: who belongs to another organization that is on stays on, and a platform admin', async () => {
  setup();
  const { body } = await switchOff('a');
  assert.deepEqual([body.affectedUsers, body.stayed], [5, 4]);
  const on = store.tables.user.filter(({ isActive }) => isActive).map(({ id }) => id);
  assert.deepEqual(on, ['both', 'both2', 'pending', 'admin', 'stranger']);
  assert.deepEqual(membershipsOf('both'), ['a', 'b'], 'it can be switched on again');
  assert.equal(row('both').sub_organizationId, 1);
  // The page doesn't take the ones who stay for people it still has to switch off
  const { members } = (await call(organizationRoute, 'GET', 'a')).body;
  assert.deepEqual(members.filter((member) => member.isActive && !member.staysOn && member.status !== 'no_membership'), []);
  // Their other organization goes too: now nothing is left that is on
  assert.equal((await switchOff('b')).body.affectedUsers, 4);
  assert.deepEqual(store.tables.user.filter(({ isActive }) => isActive).map(({ id }) => id), ['admin']);
});

test('deleting: who belongs to another organization keeps the account, and a platform admin', async () => {
  setup();
  const before = structuredClone(store.tables.user);
  const { status, body } = await remove('a');
  assert.deepEqual([status, body.deleted], [200, { members: 5, stayed: 5, subOrganizations: 1 }]);
  assert.deepEqual(deletedAccounts, ['only', 'placed', 'ended', 'withDeleted', 'off'].map(accountOf));
  assert.deepEqual(store.tables.user.map(({ id }) => id), ['both', 'both2', 'pending', 'withOff', 'admin', 'gone', 'invited', 'stranger']);
  const plain = ({ updatedAt, ...person }) => person;
  for (const name of ['stranger', 'invited', 'gone', 'both2']) assert.deepEqual(plain(row(name)), before.find(({ id }) => id === name), name);
});

test('deleting: only what ties the person to that organization ends', async () => {
  setup();
  await remove('a');
  assert.deepEqual([membershipsOf('both'), membershipsOf('both2'), membershipsOf('withOff'), membershipsOf('admin')], [['b'], ['b'], ['c'], []]);
  for (const table of ['user_role_assignments', 'user_permission_overrides']) assert.deepEqual(store.tables[table].map(({ organizationId }) => organizationId), ['b'], table);
  // They work in the only place of their other organization now, and nobody becomes a newcomer
  assert.deepEqual([row('both').sub_organizationId, row('both').isActive, row('both').info], [2, true, { kept: 'both' }]);
  assert.deepEqual([row('admin').sub_organizationId, row('admin').isActive, row('admin').info], [null, true, { kept: 'admin', onboardingComplete: true }]);
});

test('deleting: with several places in the other organization, only somebody who manages it gets one', async () => {
  const people = { member: [['a member', 'b member'], 1], manager: [['a member', 'b admin'], 1], offThenOn: [['c admin', 'a member', 'b admin'], 1] };
  setup({ people: { ...people, both: PEOPLE.both }, places: [[1, 'a'], [7, 'b'], [6, 'b'], [3, 'c']] });
  await remove('a');
  assert.deepEqual([row('member').sub_organizationId, row('member').info.onboardingComplete], [null, true]);
  assert.equal(row('manager').sub_organizationId, 6);
  assert.equal(row('offThenOn').sub_organizationId, 6, 'one that is on comes first');
});

test('two organizations deleted at the same moment: nobody is kept by both', async () => {
  // Each step of the one runs at every point of the other
  for (let pause = 0; pause < 40; pause += 1) {
    setup({ people: { shared: [['a member', 'b member'], 1], third: [['a member', 'b member', 'c member'], 1] } });
    const later = (async () => { for (let turn = 0; turn < pause; turn += 1) await null; return remove('b'); })();
    const answers = await Promise.all([remove('a'), later]);
    assert.deepEqual(answers.map(({ status }) => status), [200, 200]);
    assert.deepEqual(store.tables.user.map(({ id }) => id), ['third'], `${pause} turns later`);
    assert.deepEqual([membershipsOf('third'), row('third').sub_organizationId], [['c'], 3], `${pause} turns later`);
  }
});

test('a deletion that stopped halfway can be done again, and a reactivation ends it', async () => {
  setup();
  store.db.organizations.delete = async () => { throw new Error('stop'); };
  await assert.rejects(remove('a'), /stop/);
  const stored = () => store.tables.organizations.find(({ id }) => id === 'a');
  assert.equal(stored().status, 'inactive');
  const started = stored().info.deletionStartedAt;
  assert.ok(started);
  // On its way out, it keeps nobody for another organization
  assert.equal((await call(peopleRoute, 'GET', 'b')).body.whenDeleted.elsewhere, 0);
  await assert.rejects(remove('a'), /stop/);
  assert.equal(stored().info.deletionStartedAt, started);
  await call(statusRoute, 'PUT', 'a', { isActive: true });
  assert.deepEqual([stored().status, stored().info.deletionStartedAt, stored().info.mine], ['active', undefined, 1]);
});

test('the windows say it in words', () => {
  assert.deepEqual(whenOffLines({ go: 12, elsewhere: 3, platformAdmins: 1 }), [
    'Switch off 12 people: they lose app access immediately', 'Leave 3 people switched on, who also belong to another active organization', 'Leave 1 platform admin switched on'
  ]);
  assert.deepEqual(whenDeletedLines({ go: 1, elsewhere: 1, platformAdmins: 2 }), [
    '1 person and their data', 'The membership of 1 person, who also belong to another organization and keep their account', 'The membership of 2 platform admins, who keep their account'
  ]);
  assert.deepEqual([whenOffLines({ go: 0, elsewhere: 0, platformAdmins: 0 }), whenDeletedLines({ go: 0, elsewhere: 0, platformAdmins: 0 })], [['Switch off nobody'], ['No person']]);
  assert.deepEqual([outcome(5, 2, 'switched off'), outcome(1, 0, 'deleted')], ['5 people switched off, 2 stayed.', '1 person deleted.']);
});
