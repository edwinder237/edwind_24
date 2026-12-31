// Run with: node --test tests/unit/organizationPeople.test.mjs
// Who is switched off with an organization, who is deleted with it, and who stays because they
// also belong to another one. In memory: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { leaveOrganization } from '../../src/lib/organization/organizationPeople.js';
import { outcome, whenDeletedLines, whenOffLines } from '../../src/lib/organization/peopleWords.js';

register('../helpers/routeLoader.mjs', import.meta.url);
const accountOf = (name) => `user_${name.padEnd(12, '0')}`;
Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'made_up', PLATFORM_ADMIN_USER_IDS: accountOf('admin') });
// A cache of the app cleans up on a timer, which would keep this file running after its last test
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
let deletedAccounts;
let endedAtWorkos;
let atWorkos;
globalThis.fetch = async (url, { method } = {}) => {
  const { pathname, searchParams } = new URL(url);
  const [, kind, id] = pathname.replace('/user_management', '').match(/^\/(\w+)\/?(\w*)$/) || [];
  if (atWorkos.failing === kind || (method && atWorkos.failing === id)) return Response.json({ message: 'down' }, { status: 400 });
  if (method === 'DELETE' && kind === 'users') deletedAccounts.push(id);
  if (method === 'DELETE' && kind === 'organization_memberships') endedAtWorkos.push(id);
  if (method === 'DELETE') return atWorkos.gone ? Response.json({ message: 'gone' }, { status: 404 }) : new Response(null, { status: 204 });
  const [user, organization] = [searchParams.get('user_id'), searchParams.get('organization_id')];
  const listed = {
    organization_memberships: user ? [{ object: 'organization_membership', id: `om_${user}_${organization}`, user_id: user, organization_id: organization, status: 'active', role: { slug: 'member' } }] : [],
    users: atWorkos.byEmail ? [{ object: 'user', id: atWorkos.byEmail }] : []
  };
  return Response.json({ object: 'list', data: listed[kind] || [], list_metadata: {} });
};

let store;
useAsSharedClient(() => store);
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { default: peopleRoute } = await import('../../src/pages/api/internal/organizations/[id]/people.js');
const { default: statusRoute } = await import('../../src/pages/api/internal/organizations/[id]/status.js');
const { default: personRoute } = await import('../../src/pages/api/internal/organizations/[id]/users/[userId].js');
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
  endedAtWorkos = [];
  atWorkos = {};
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
/** The info of a person, and which memberships are noted in it as just ended */
const infoOf = (name) => { const { endedMemberships = {}, ...info } = row(name).info; return [info, Object.keys(endedMemberships).sort()]; };
const membershipsOf = (name) => store.tables.organization_memberships.filter(({ userId }) => userId === name).map(({ organizationId }) => organizationId);

async function call(route, method, id, body = {}, more = {}) {
  const res = makeRes();
  const { log, error } = console;
  Object.assign(console, { log() {}, error() {} });
  try {
    await route[method]({ method, query: { id, ...more }, body, headers: {}, platformAdmin: { userId: accountOf('admin'), accountId: 'caller' } }, res);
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
  assert.deepEqual(body, { whenOff: { go: 5, elsewhere: 3, platformAdmins: 1 }, whenDeleted: { go: 4, elsewhere: 5, platformAdmins: 1 } });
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
  assert.deepEqual([status, body.deleted], [200, { members: 4, stayed: 6, subOrganizations: 1 }]);
  assert.deepEqual(deletedAccounts, ['only', 'placed', 'withDeleted', 'off'].map(accountOf));
  assert.deepEqual(store.tables.user.map(({ id }) => id), ['both', 'both2', 'pending', 'ended', 'withOff', 'admin', 'gone', 'invited', 'stranger']);
  // Off in the other organization, and that can be switched on again there
  assert.deepEqual([membershipsOf('ended'), row('ended').isActive, row('ended').sub_organizationId, row('ended').info.onboardingComplete], [['b'], true, null, true]);
  const plain = ({ updatedAt, info: { endedMemberships, ...info }, ...person }) => ({ ...person, info });
  for (const name of ['stranger', 'invited', 'gone', 'both2']) assert.deepEqual(plain(row(name)), before.find(({ id }) => id === name), name);
});

test('deleting: only what ties the person to that organization ends', async () => {
  setup();
  await remove('a');
  assert.deepEqual([membershipsOf('both'), membershipsOf('both2'), membershipsOf('withOff'), membershipsOf('admin')], [['b'], ['b'], ['c'], []]);
  for (const table of ['user_role_assignments', 'user_permission_overrides']) assert.deepEqual(store.tables[table].map(({ organizationId }) => organizationId), ['b'], table);
  // They work in the only place of their other organization now, and nobody becomes a newcomer
  assert.deepEqual([row('both').sub_organizationId, row('both').isActive, ...infoOf('both')], [2, true, { kept: 'both' }, ['om_both_a']]);
  assert.deepEqual([row('admin').sub_organizationId, row('admin').isActive, ...infoOf('admin')], [null, true, { kept: 'admin', onboardingComplete: true }, ['om_admin_a']]);
  assert.deepEqual([row('both2').sub_organizationId, ...infoOf('both2')], [2, { kept: 'both2' }, ['om_both2_a']], 'also of who works elsewhere');
  assert.deepEqual(infoOf('stranger'), [{ kept: 'stranger' }, []]);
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

const removeOne = (userId, more = {}, id = 'a') => call(personRoute, 'DELETE', id, {}, { userId, ...more });

test('deleting: a person whose account could not be deleted stays, with the organization, for the next try', async () => {
  for (const [failing, left] of [[accountOf('only'), 'only'], ['users', 'noAccount']]) {
    setup({ people: { only: PEOPLE.only, off: PEOPLE.off, both: PEOPLE.both, noAccount: [['a member'], 1, { workos_user_id: null }] } });
    if (failing === 'users') { row('only').workos_user_id = null; store.tables.user = store.tables.user.filter(({ id }) => ['only', 'noAccount'].includes(id)); }
    atWorkos.failing = failing;
    const first = await remove('a');
    assert.equal(first.status, 502);
    assert.match(first.body.error, failing === 'users' ? /^2 of 2 people/ : /^1 of 4 people/);
    assert.ok(row(left), left);
    if (failing !== 'users') assert.deepEqual([Boolean(row('off')), membershipsOf('both')], [false, ['b']], 'everybody else is done');
    const { status } = store.tables.organizations.find(({ id }) => id === 'a');
    assert.equal(status, 'inactive');
    atWorkos = { gone: true };
    assert.equal((await remove('a')).status, 200, 'an account that is gone counts as deleted');
    assert.deepEqual([row(left), store.tables.organizations.some(({ id }) => id === 'a')], [undefined, false]);
  }
});

test('deleting: it stops when the billing or the organization at the sign-in service cannot be ended', async () => {
  const { customers } = getStripe();
  const { search } = customers;
  const isThere = () => store.tables.organizations.find(({ id }) => id === 'a')?.status;
  setup();
  customers.search = async () => { throw new Error('secret detail'); };
  const billing = await remove('a');
  customers.search = search;
  assert.deepEqual([billing.status, isThere(), deletedAccounts, membershipsOf('both')], [502, 'inactive', [], ['a', 'b']], 'before anybody is touched');
  assert.match(billing.body.error, /billing could not be ended.*may still be charged.*switched off and not deleted yet/);
  assert.doesNotMatch(billing.body.error, /secret/);

  atWorkos.failing = 'org_a';
  const signIn = await remove('a');
  assert.deepEqual([signIn.status, isThere()], [502, 'inactive']);
  assert.match(signIn.body.error, /sign-in service.*not deleted yet/);

  atWorkos = { gone: true };
  store.tables.subscriptions.push({ id: 1, organizationId: 'a', planId: 'essential', status: 'canceled', stripeCustomerId: 'cus_1' });
  Object.assign(getStripe().customers, { retrieve: async (id) => ({ id, metadata: {} }), del: async () => assert.fail('not marked, so kept'), search: async () => ({ data: [{ id: 'cus_2', metadata: { organizationId: 'a', environment: 'local' } }] }) });
  Object.assign(getStripe().subscriptions, { list: async () => ({ data: [] }) });
  const known = customers.retrieve;
  customers.retrieve = async () => { throw Object.assign(new Error('secret detail'), { code: 'resource_missing' }); };
  const wrongKey = await remove('a');
  customers.retrieve = known;
  assert.deepEqual([wrongKey.status, isThere()], [502, 'inactive']);
  assert.match(wrongKey.body.error, /^Stripe does not know its customer, so it may still be charged\. Check the Stripe key\. The organization is switched off and not deleted yet/);
  Object.assign(getStripe().subscriptionSchedules, { list: async () => ({ data: [] }) });
  const done = await remove('a');
  customers.search = search;
  assert.deepEqual([done.status, isThere()], [200, undefined], 'gone there already');
  assert.equal(done.body.warning, 'Its own subscriptions have ended. Kept at Stripe: its customer, because it is not marked as this organization\'s or somebody else has a subscription on it; 1 other customer made for it.');

  // A stored subscription of another environment is left running, and that is said
  setup();
  store.tables.subscriptions.push({ id: 1, organizationId: 'a', planId: 'essential', status: 'active', stripeCustomerId: null, stripeSubscriptionId: 'sub_x' });
  Object.assign(getStripe().subscriptions, { retrieve: async (id) => ({ id, metadata: { organizationId: 'a', environment: 'preview' } }), cancel: async () => assert.fail('not its own') });
  const copied = await remove('a');
  assert.deepEqual([copied.status, isThere()], [200, undefined]);
  assert.match(copied.body.warning, /Kept at Stripe: the subscription stored for it, marked as another organization's or another environment's\.$/);
});

test('deleting: each person is looked at again right before', async () => {
  setup({ people: { first: [['a member'], 1], joins: [['a member'], 1], loses: [['a member', 'b member'], 1], left: [['a member', 'b member'], 1] } });
  const { deleteMany } = store.db.user;
  store.db.user.deleteMany = async (args) => {
    if (args.where.id === 'first') {
      store.tables.organization_memberships.push({ id: 'new', userId: 'joins', organizationId: 'b', workos_membership_id: 'om_new', workos_role: 'member', status: 'active', createdAt: new Date() });
      store.tables.organization_memberships = store.tables.organization_memberships.filter(({ id }) => !['loses-b', 'left-a'].includes(id));
    }
    return deleteMany(args);
  };
  const { status, body } = await remove('a');
  assert.deepEqual([status, body.deleted.members, body.deleted.stayed], [200, 2, 2]);
  assert.deepEqual([store.tables.user.map(({ id }) => id), deletedAccounts], [['joins', 'left'], ['first', 'loses'].map(accountOf)]);
  assert.deepEqual([membershipsOf('joins'), membershipsOf('left')], [['b'], ['b']]);
});

test('deleting: a platform admin without an account in the record is found by address and stays', async () => {
  setup({ people: { boss: [['a member'], 1, { workos_user_id: null }], both: PEOPLE.both } });
  atWorkos.byEmail = accountOf('admin');
  const { status, body } = await remove('a');
  assert.deepEqual([status, body.deleted.members, body.deleted.stayed], [200, 0, 2]);
  assert.deepEqual([Boolean(row('boss')), membershipsOf('boss'), deletedAccounts], [true, [], []]);
});

test('leaving: the person is held before they are read, so a change next to it is not undone', async () => {
  setup({ people: { admin: PEOPLE.admin } });
  const { $transaction } = store.db;
  const change = () => { row('admin').info = { ...row('admin').info, other: true }; };
  store.db.$transaction = async (work) => {
    let isHeld = false;
    let isDone = false;
    const answer = await $transaction((tx) => {
      const user = Object.create(tx.user);
      user.updateMany = async (args) => { isHeld = true; return tx.user.updateMany(args); };
      user.findUnique = async (args) => {
        const found = structuredClone(await tx.user.findUnique(args));
        if (!isHeld) { isDone = true; change(); }
        return found;
      };
      return work(Object.assign(Object.create(tx), { user }));
    });
    // Whoever waited for the row changes it now
    if (!isDone) change();
    return answer;
  };
  assert.equal(await leaveOrganization(store.db, 'admin', 'a'), true);
  assert.deepEqual(infoOf('admin'), [{ kept: 'admin', onboardingComplete: true, other: true }, ['om_admin_a']]);
});

test('the page knows what deleting each person does', async () => {
  setup();
  const { members } = (await call(organizationRoute, 'GET', 'a')).body;
  const names = (what) => members.filter(({ whenRemoved }) => whenRemoved === what).map(({ id }) => id).sort();
  assert.deepEqual(names('refused'), ['admin']);
  assert.deepEqual(names('leaves'), ['both', 'both2', 'ended', 'pending', 'withOff']);
  assert.deepEqual(names('deleted'), ['gone', 'invited', 'off', 'only', 'placed', 'withDeleted']);
  assert.ok(members.every((member) => !('organization_memberships' in member)), 'where else they belong stays here');
});

test('deleting one person: who belongs elsewhere only leaves this organization', async () => {
  setup();
  const { status, body } = await removeOne('both', { keepsAccount: 'true' });
  assert.deepEqual([status, body.message, body.deleted], [200, 'User "both" removed from this organization', undefined]);
  assert.deepEqual([deletedAccounts, endedAtWorkos], [[], [`om_${accountOf('both')}_org_a`]]);
  assert.deepEqual([membershipsOf('both'), row('both').sub_organizationId, row('both').isActive], [['b'], 2, true]);
  assert.deepEqual(infoOf('both'), [{ kept: 'both' }, ['om_both_a', `om_${accountOf('both')}_org_a`]], 'the one here, and the one that ended at the service');
  for (const table of ['user_role_assignments', 'user_permission_overrides']) assert.deepEqual(store.tables[table].map(({ organizationId }) => organizationId), ['b'], table);
  assert.equal((await removeOne('both')).status, 400, 'no longer of this organization');
  // Now it is their only one
  assert.deepEqual((await removeOne('both', {}, 'b')).body.deleted, { id: 'both', email: 'both@example.test' });
  assert.deepEqual([row('both'), deletedAccounts], [undefined, [accountOf('both')]]);
});

test('deleting one person: a platform admin is refused, also one found by address, and also one who belongs elsewhere', async () => {
  setup({ people: { ...PEOPLE, admin: [['a admin', 'b member'], 1] } });
  assert.equal((await removeOne('admin')).status, 400);
  atWorkos.byEmail = accountOf('admin');
  assert.equal((await removeOne('invited')).status, 400);
  assert.deepEqual([membershipsOf('admin'), Boolean(row('invited')), deletedAccounts, endedAtWorkos], [['a', 'b'], true, [], []]);
});

test('deleting one person: when the sign-in service does not answer, nothing changes', async () => {
  for (const [name, failing] of [['both', 'organization_memberships'], ['invited', 'users']]) {
    setup();
    atWorkos.failing = failing;
    assert.equal((await removeOne(name)).status, 502, name);
    assert.deepEqual([membershipsOf(name), row(name).sub_organizationId, deletedAccounts], [PEOPLE[name][0].map((text) => text[0]), 1, []], name);
  }
  setup();
  atWorkos.failing = accountOf('only');
  assert.deepEqual([(await removeOne('only')).status, Boolean(row('only'))], [502, true], 'the record stays with the account');
  setup();
  atWorkos.gone = true;
  assert.equal((await removeOne('both')).status, 200, 'a membership that is gone there already');
  assert.deepEqual(membershipsOf('both'), ['b']);
});

test('deleting one person: somebody the window kept is never deleted instead', async () => {
  setup();
  assert.equal((await removeOne('only', { keepsAccount: 'true' })).status, 409);
  // The other membership ends right after the first look
  const { $transaction } = store.db;
  store.db.$transaction = async (work) => {
    await store.db.organization_memberships.deleteMany({ where: { userId: 'both', organizationId: 'b' } });
    return $transaction(work);
  };
  assert.equal((await removeOne('both', { keepsAccount: 'true' })).status, 409);
  assert.deepEqual([membershipsOf('both'), Boolean(row('only')), deletedAccounts], [['a'], true, []]);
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
