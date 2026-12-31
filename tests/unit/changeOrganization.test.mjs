// Run with: node --test tests/unit/changeOrganization.test.mjs
// Several screens keep their own values in one field of an organization, its info. Each of them
// changes it as it is at that moment. In memory: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { changeOrganization } from '../../src/lib/organization/changeOrganization.js';
import { updateOwnOrganizationSettings } from '../../src/lib/organization/organizationSettings.js';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'made_up' });
globalThis.fetch = async () => { throw new Error('no network in tests'); };

let store;
useAsSharedClient(() => store);
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { default: statusRoute } = await import('../../src/pages/api/internal/organizations/[id]/status.js');
Object.assign(getStripe().customers, { search: async () => ({ data: [] }) });
Object.assign(getStripe().checkout.sessions, { list: async () => ({ data: [] }) });

const organization = () => store.tables.organizations[0];
function setup(overrides = {}) {
  store = createSchemaDb({ organizations: [{ id: 'org-1', title: 'Company a', status: 'active', info: { mine: 1 }, ...overrides }], subscriptions: [], user: [], organization_memberships: [] });
}

/**
 * As a database does: somebody else's change of the row waits while a transaction holds it, and goes in
 * right after a read when it does not. Every transaction has one such change next to it.
 */
function withSomebodyElse() {
  const { $transaction } = store.db;
  let number = 0;
  store.db.$transaction = async work => {
    number += 1;
    const key = `other${number}`;
    let isHeld = false;
    let isDone = false;
    const change = () => { isDone = true; organization().info = { ...organization().info, [key]: true }; };
    const answer = await $transaction(tx => {
      const organizations = Object.create(tx.organizations);
      for (const method of ['update', 'updateMany']) organizations[method] = async args => { isHeld = true; return tx.organizations[method](args); };
      organizations.findUnique = async args => {
        const found = structuredClone(await tx.organizations.findUnique(args));
        if (!isHeld && !isDone) change();
        return found;
      };
      return work(Object.assign(Object.create(tx), { organizations }));
    });
    if (!isDone) change();
    return answer;
  };
  return () => Array.from({ length: number }, (_, index) => organization().info[`other${index + 1}`]);
}

const setStatus = async isActive => {
  const res = makeRes();
  await statusRoute.PUT({ method: 'PUT', query: { id: 'org-1' }, body: { isActive }, platformAdmin: { userId: 'owner-1', accountId: 'none' }, headers: {} }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
};
const contact = () => updateOwnOrganizationSettings({ db: store.db, orgContext: { organizationId: 'org-1', userId: 'u1' }, body: { organizationName: 'New', address: '2 New Street' } });

test('a change of somebody else at the same moment stays, whichever screen stores something', async () => {
  for (const [name, act, transactions] of [['deactivate', () => setStatus(false), 2], ['reactivate', () => setStatus(true), 1], ['contact details', contact, 1]]) {
    setup();
    const others = withSomebodyElse();
    await act();
    assert.deepEqual(others(), Array(transactions).fill(true), name);
    assert.equal(organization().info.mine, 1, name);
  }
});

test('a reactivation keeps everything else in the info, and says when and by whom', async () => {
  const info = { address: '1 Old Street', deactivatedAt: 'then', deactivatedBy: 'owner-1', deactivatedUserCount: 3, deactivationFinishedAt: 'later' };
  setup({ status: 'inactive', info });
  await setStatus(true);
  const { reactivatedAt, reactivatedBy, ...rest } = organization().info;
  assert.deepEqual([organization().status, rest, reactivatedBy], ['active', info, 'owner-1']);
  assert.ok(Date.parse(reactivatedAt) > 0);
});

const own = (id, title) => ({ id, title, organizationId: 'org-1' });
const names = () => store.tables.sub_organizations.map(({ title }) => title);
const save = (body) => updateOwnOrganizationSettings({ db: store.db, orgContext: { organizationId: 'org-1', userId: 'u1' }, body: { organizationName: 'New', subOrganizationName: 'Renamed', ...body } });
function withTeams(rows) {
  setup();
  store.tables.organizations.push({ id: 'org-2', title: 'Company b' });
  (store.tables.sub_organizations ??= []).push(...structuredClone(rows), { id: 9, title: 'Of another', organizationId: 'org-2' });
}

test('the settings rename the one sub-organization the form showed, and no other', async () => {
  withTeams([own(1, 'One'), own(2, 'Two')]);
  assert.equal((await save({ subOrganizationId: 2 })).status, 200);
  assert.deepEqual(names(), ['One', 'Renamed', 'Of another']);
  // A page that doesn't say which one yet
  withTeams([own(1, 'One'), own(2, 'Two')]);
  assert.equal((await save({})).status, 200);
  assert.deepEqual([names(), organization().title], [['One', 'Two', 'Of another'], 'New']);
  withTeams([own(1, 'One')]);
  await save({});
  assert.deepEqual(names(), ['Renamed', 'Of another']);
});

test('the settings are stored all together or not at all', async () => {
  for (const subOrganizationId of [9, 77, 'x', { gt: 0 }]) {
    withTeams([own(1, 'One')]);
    const before = structuredClone(store.tables);
    await assert.rejects(save({ subOrganizationId }), /Sub-organization not found/);
    assert.deepEqual(store.tables, before, JSON.stringify(subOrganizationId));
  }
});

test('without the organization, or when it is no longer as asked, nothing is stored', async () => {
  setup();
  const before = structuredClone(store.tables);
  const change = () => assert.fail('not asked');
  assert.equal(await changeOrganization(store.db, { id: 'org-9' }, change), false);
  assert.equal(await changeOrganization(store.db, { id: 'org-1', status: 'inactive' }, change), false);
  assert.deepEqual(store.tables, before);
  store.tables.organizations = [];
  assert.equal((await contact()).status, 404);
});

test('an info that holds nothing usable counts as empty', async () => {
  for (const info of [null, 'text', ['a']]) {
    setup({ info });
    assert.equal((await contact()).status, 200);
    assert.equal(organization().info.address, '2 New Street');
    assert.ok(!('0' in organization().info));
  }
});
