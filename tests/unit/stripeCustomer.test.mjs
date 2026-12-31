// Run with: node --test tests/unit/stripeCustomer.test.mjs
// Which Stripe customer a checkout uses: an in-memory database and a stand-in for Stripe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => { throw new Error('no network in tests'); };

let store;
useAsSharedClient(() => store);
const { getOrCreateCustomer, getStripe } = await import('../../src/lib/stripe/stripeService.js');

const customer = (id, created, extra = {}) => ({ id, created, metadata: { organizationId: 'org-a' }, ...extra });

function setup({ stored, found = [], live = {}, searchFails = false } = {}) {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }],
    subscription_plans: [{ id: 1, planId: 'essential', name: 'E' }],
    subscriptions: stored === undefined ? [] : [{ id: 1, organizationId: 'org-a', planId: 'essential', status: 'active', stripeCustomerId: stored }]
  });
  const made = [];
  const stripe = getStripe();
  stripe.customers.retrieve = async id => (id === 'cus_deleted' ? { id, deleted: true } : { id });
  stripe.customers.search = async () => {
    if (searchFails) throw Object.assign(new Error('down'), { type: 'StripeConnectionError' });
    return { data: found };
  };
  stripe.customers.create = async data => { made.push(data); return { id: 'cus_new' }; };
  stripe.subscriptions.list = async ({ customer: id }) => ({ data: (live[id] || []).map(status => ({ status })) });
  return made;
}
async function chosen() {
  const original = console.error;
  console.error = () => {};
  try { return (await getOrCreateCustomer('org-a')).id; } finally { console.error = original; }
}
const storedCustomer = async () => (await store.db.subscriptions.findUnique({ where: { organizationId: 'org-a' } })).stripeCustomerId;

test('the stored customer comes first', async () => {
  const made = setup({ stored: 'cus_stored', found: [customer('cus_1', 1)] });
  assert.equal(await chosen(), 'cus_stored');
  assert.equal(made.length, 0);
});

test('a customer made at an earlier attempt is used again, and stored when there is a row', async () => {
  for (const stored of [undefined, null, 'cus_deleted']) {
    const made = setup({ stored, found: [customer('cus_1', 1)] });
    assert.equal(await chosen(), 'cus_1');
    assert.equal(made.length, 0);
    if (stored !== undefined) assert.equal(await storedCustomer(), 'cus_1');
  }
});

test('of several, the one with a live subscription is used, else the newest', async () => {
  const found = [customer('cus_1', 1), customer('cus_3', 3), customer('cus_2', 2)];
  setup({ found, live: { cus_1: ['past_due'], cus_3: ['canceled'] } });
  assert.equal(await chosen(), 'cus_1');
  setup({ found });
  assert.equal(await chosen(), 'cus_3');
});

test('a deleted customer, or one of another organization, is never used', async () => {
  const made = setup({ found: [customer('cus_1', 1, { deleted: true }), customer('cus_2', 2, { metadata: { organizationId: 'org-b' } }), customer('cus_3', 3, { metadata: {} })] });
  assert.equal(await chosen(), 'cus_new');
  assert.equal(made.length, 1);
  assert.equal(made[0].metadata.organizationId, 'org-a');
});

test('when Stripe cannot search, a payment is not blocked', async () => {
  const made = setup({ searchFails: true });
  assert.equal(await chosen(), 'cus_new');
  assert.equal(made.length, 1);
});
