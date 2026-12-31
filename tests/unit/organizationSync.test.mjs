// Run with: node --test tests/unit/organizationSync.test.mjs
// The sync, the return from a checkout and the webhook, on one in-memory row: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrganizationSync } from '../../src/lib/stripe/organizationSync.js';
import { createWebhookProcessor } from '../../src/lib/stripe/webhookProcessor.js';
import { createFakeDb, stripeSubscription, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

process.env.VERCEL_ENV = 'production';
const ENDED = ['canceled', 'incomplete_expired'];
const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' });
const CALLER = { type: 'sync', changedBy: 'user-1', changedByRole: 'admin' };
const PAID = { type: 'checkout.session.completed', changedBy: 'checkout_return', changedByRole: 'system' };

function setup({ rows = [subscriptionRow()], stripe = {}, customerIds = ['cus_1'] } = {}) {
  const { db, state } = createFakeDb({ rows });
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async id => {
      if (stripe[id] instanceof Error) throw stripe[id];
      if (!stripe[id]) throw missing();
      return structuredClone(stripe[id]);
    },
    getPlanFromPriceId: async id => ({ price_pro: { planId: 'professional' }, price_ess: { planId: 'essential' } })[id] || null,
    now: () => new Date('2026-06-01T00:00:00Z')
  });
  const listed = [];
  const sync = createOrganizationSync({
    db,
    processor,
    // As Stripe does: ended subscriptions are left out
    listSubscriptions: async customer => {
      listed.push(customer);
      if (customer === 'cus_gone') throw missing();
      return Object.values(stripe).filter(s => s.customer === customer && !ENDED.includes(s.status));
    },
    findCustomerIds: async () => customerIds
  });
  const webhook = (type, object) => processor.processEvent({ id: 'evt_1', type, data: { object } });
  return { ...sync, webhook, db, state, stripe, listed, row: () => state.rows[0] };
}

const DETACHED = { stripeSubscriptionId: null, stripePriceId: null };

for (const status of ['past_due', 'unpaid', 'paused', 'incomplete']) {
  test(`a stored subscription that is ${status} is read by its own id and stays`, async () => {
    const s = setup({ stripe: { sub_x: stripeSubscription({ status }) } });
    assert.equal((await s.syncOrganization('org-1', CALLER)).outcome, 'updated');
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], [status, 'sub_x']);
    assert.deepEqual(s.listed, []);
  });
}

test('a suspension set by an administrator is never replaced', async () => {
  for (const status of ['active', 'trialing', 'past_due', 'canceled']) {
    for (const held of [{}, DETACHED]) {
      const s = setup({ rows: [subscriptionRow({ status: 'suspended', ...held })], stripe: { sub_x: stripeSubscription({ status }) } });
      await s.syncOrganization('org-1', CALLER, { createMissing: true });
      assert.equal(s.row().status, 'suspended', `sync, ${status}`);
      await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID });
      assert.equal(s.row().status, 'suspended', `checkout, ${status}`);
    }
  }
});

test('canceled is stored only when Stripe says that very subscription ended', async () => {
  for (const status of ENDED) {
    const s = setup({ stripe: { sub_x: stripeSubscription({ status }) } });
    assert.equal((await s.syncOrganization('org-1', CALLER)).outcome, 'ended');
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['canceled', null]);
    assert.equal(s.state.history.length, 1);
    assert.deepEqual([s.state.history[0].changedBy, s.state.history[0].changedByRole, s.state.history[0].metadata], ['user-1', 'admin', { source: 'sync' }]);
  }
});

test('nothing found changes nothing, and a stored id is never dropped', async () => {
  const cases = [
    ['subscription_not_found_in_stripe', subscriptionRow()],
    ['no_live_subscription', subscriptionRow(DETACHED)],
    ['no_live_subscription', subscriptionRow({ ...DETACHED, stripeCustomerId: 'cus_gone' })],
    ['no_customer', subscriptionRow({ ...DETACHED, stripeCustomerId: null })]
  ];
  for (const [reason, row] of cases) {
    const s = setup({ rows: [row] });
    const before = structuredClone(s.state);
    assert.deepEqual(await s.syncOrganization('org-1', CALLER, { createMissing: true }), { outcome: 'nothing_found', reason });
    assert.deepEqual(s.state, before);
  }
});

test('a failing Stripe is an error, not an empty answer', async () => {
  const s = setup({ stripe: { sub_x: Object.assign(new Error('down'), { type: 'StripeConnectionError' }) } });
  const before = structuredClone(s.state);
  await assert.rejects(s.syncOrganization('org-1', CALLER), { reason: 'stripe_request_failed' });
  assert.deepEqual(s.state, before);
});

test('after the stored subscription ended, a newer live one is attached', async () => {
  const s = setup({ stripe: { sub_x: stripeSubscription({ status: 'canceled' }), sub_y: stripeSubscription({ id: 'sub_y' }) } });
  assert.equal((await s.syncOrganization('org-1', CALLER)).outcome, 'updated');
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['active', 'sub_y']);
});

test('of several, an active subscription goes before a trial and a late payment', async () => {
  const s = setup({
    rows: [subscriptionRow(DETACHED)],
    stripe: { sub_a: stripeSubscription({ id: 'sub_a', status: 'past_due' }), sub_b: stripeSubscription({ id: 'sub_b', status: 'trialing' }), sub_c: stripeSubscription({ id: 'sub_c' }) }
  });
  await s.syncOrganization('org-1', CALLER);
  assert.equal(s.row().stripeSubscriptionId, 'sub_c');
});

test('an organization without a row gets one only when asked, and only from a subscription that names it', async () => {
  let s = setup({ rows: [], stripe: { sub_x: stripeSubscription() } });
  assert.deepEqual(await s.syncOrganization('org-1', CALLER), { outcome: 'nothing_found', reason: 'no_row' });
  assert.equal(s.state.rows.length, 0);
  assert.equal((await s.syncOrganization('org-1', CALLER, { createMissing: true })).outcome, 'updated');
  assert.deepEqual([s.row().organizationId, s.row().stripeCustomerId, s.row().stripeSubscriptionId, s.row().planId, s.row().status], ['org-1', 'cus_1', 'sub_x', 'professional', 'active']);

  for (const [reason, overrides] of [
    ['names_another_organization', { metadata: { organizationId: 'org-2' } }],
    ['names_another_organization', { metadata: {} }],
    ['unknown_price', { items: { data: [{ current_period_start: 1, current_period_end: 2, price: { id: 'price_other' } }] } }],
    ['period_missing', { items: { data: [{ price: { id: 'price_pro' } }] } }]
  ]) {
    s = setup({ rows: [], stripe: { sub_x: stripeSubscription(overrides) } });
    // One that names another organization is not even looked at by the sync; the checkout return refuses it too
    const seen = reason === 'names_another_organization' ? 'no_live_subscription' : reason;
    assert.deepEqual(await s.syncOrganization('org-1', CALLER, { createMissing: true }), { outcome: 'nothing_found', reason: seen });
    assert.deepEqual(await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID }), { attached: false, reason });
    assert.equal(s.state.rows.length, 0);
  }
});

test('the sync and the webhook end in the same row, in both orders', async () => {
  for (const status of ['active', 'past_due', 'unpaid', 'canceled']) {
    for (const start of [{}, { status: 'suspended' }]) {
      const ends = [];
      for (const order of [['sync', 'webhook'], ['webhook', 'sync'], ['webhook']]) {
        const s = setup({ rows: [subscriptionRow(start)], stripe: { sub_x: stripeSubscription({ status }) } });
        for (const step of order) {
          if (step === 'sync') await s.syncOrganization('org-1', CALLER, { createMissing: true });
          else await s.webhook('customer.subscription.updated', { id: 'sub_x' });
        }
        const { updatedAt, ...row } = s.row();
        ends.push({ row, entries: s.state.history.length });
      }
      assert.deepEqual(ends[0], ends[2], `sync first, ${status}`);
      assert.deepEqual(ends[1], ends[2], `webhook first, ${status}`);
    }
  }
});

test('the return from a checkout and the webhook attach once, in both orders', async () => {
  const back = s => s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID });
  const event = s => s.webhook('checkout.session.completed', { subscription: 'sub_x', metadata: { organizationId: 'org-1' } });
  for (const order of [[back, event], [event, back]]) {
    const s = setup({ rows: [subscriptionRow(DETACHED)], stripe: { sub_x: stripeSubscription() } });
    const results = [];
    for (const step of order) results.push(await step(s));
    assert.deepEqual(results.find(result => 'attached' in result), { attached: true, planId: 'professional' });
    assert.equal(s.row().stripeSubscriptionId, 'sub_x');
    assert.equal(s.state.history.length, 1);
  }
});

test('when the webhook writes in between, the return from a checkout looks again and still ends attached', async () => {
  const s = setup({ rows: [subscriptionRow(DETACHED)], stripe: { sub_x: stripeSubscription() } });
  const transaction = s.db.$transaction;
  let first = true;
  s.db.$transaction = async run => {
    if (first) {
      first = false;
      await s.webhook('checkout.session.completed', { subscription: 'sub_x', metadata: { organizationId: 'org-1' } });
    }
    return transaction(run);
  };
  assert.deepEqual(await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID }), { attached: true, planId: 'professional' });
  assert.equal(s.state.history.length, 1);
});

test('a row made in between by a second click is used, not made twice', async () => {
  const s = setup({ rows: [], stripe: { sub_x: stripeSubscription() } });
  const both = await Promise.all([1, 2].map(() => s.syncOrganization('org-1', CALLER, { createMissing: true })));
  assert.ok(both.every(({ outcome }) => outcome === 'updated' || outcome === 'unchanged'));
  assert.equal(s.state.rows.length, 1);
});

test('a row that keeps changing ends in an error after three looks', async () => {
  const s = setup({ stripe: { sub_x: stripeSubscription({ status: 'past_due' }) } });
  let looks = 0;
  s.db.$transaction = async () => { looks += 1; throw Object.assign(new Error('x'), { reason: 'row_changed_meanwhile' }); };
  await assert.rejects(s.syncOrganization('org-1', CALLER));
  assert.equal(looks, 3);
});

test('a checkout does not replace a subscription that is still running, and does replace one that ended', async () => {
  const paid = stripeSubscription({ id: 'sub_y' });
  let s = setup({ stripe: { sub_x: stripeSubscription(), sub_y: paid } });
  assert.deepEqual(await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_y', caller: PAID }), { attached: false, reason: 'row_holds_another_subscription' });
  assert.equal(s.row().stripeSubscriptionId, 'sub_x');

  s = setup({ stripe: { sub_x: stripeSubscription({ status: 'canceled' }), sub_y: paid } });
  assert.equal((await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_y', caller: PAID })).attached, true);
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['active', 'sub_y']);
});

test('a first row is made only from a live subscription, a late payment included', async () => {
  for (const status of ['active', 'trialing', 'past_due']) {
    const s = setup({ rows: [], stripe: { sub_x: stripeSubscription({ status }) } });
    assert.equal((await s.syncOrganization('org-1', CALLER, { createMissing: true })).outcome, 'updated', status);
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], [status, 'sub_x']);
  }
  for (const status of ['unpaid', 'paused', 'incomplete', ...ENDED]) {
    const s = setup({ rows: [], stripe: { sub_x: stripeSubscription({ status }) } });
    // The return from a checkout names the subscription itself, so no list filters it first
    assert.deepEqual(await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID }), { attached: false, reason: 'subscription_not_live' }, status);
    assert.equal(s.state.rows.length, 0);
  }
});

test('a late payment counts as live for a row that holds no subscription; unpaid, paused and incomplete do not', async () => {
  let s = setup({ rows: [subscriptionRow(DETACHED)], stripe: { sub_x: stripeSubscription({ status: 'past_due' }) } });
  assert.equal((await s.syncOrganization('org-1', CALLER)).outcome, 'updated');
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['past_due', 'sub_x']);
  for (const status of ['unpaid', 'paused', 'incomplete']) {
    s = setup({ rows: [subscriptionRow(DETACHED)], stripe: { sub_x: stripeSubscription({ status }) } });
    assert.deepEqual(await s.syncOrganization('org-1', CALLER), { outcome: 'nothing_found', reason: 'no_live_subscription' }, status);
    assert.equal(s.row().stripeSubscriptionId, null);
  }
});

test('without a row every customer of the organization is looked at, and only its own subscriptions count', async () => {
  const paid = stripeSubscription({ id: 'sub_paid', customer: 'cus_2' });
  const foreign = stripeSubscription({ id: 'sub_foreign', customer: 'cus_1', metadata: { organizationId: 'org-2' } });
  for (const customerIds of [['cus_1', 'cus_2', 'cus_gone'], ['cus_gone', 'cus_2', 'cus_1']]) {
    const s = setup({ rows: [], stripe: { sub_foreign: foreign, sub_paid: paid }, customerIds });
    assert.equal((await s.syncOrganization('org-1', CALLER, { createMissing: true })).outcome, 'updated');
    assert.deepEqual([s.row().stripeCustomerId, s.row().stripeSubscriptionId], ['cus_2', 'sub_paid']);
  }
  const none = setup({ rows: [], customerIds: [] });
  assert.deepEqual(await none.syncOrganization('org-1', CALLER, { createMissing: true }), { outcome: 'nothing_found', reason: 'no_customer' });
});

test('a first row is not made from a subscription of another environment', async () => {
  const metadata = { organizationId: 'org-1', environment: 'preview' };
  const s = setup({ rows: [], stripe: { sub_x: stripeSubscription({ metadata }) } });
  assert.equal((await s.syncOrganization('org-1', CALLER, { createMissing: true })).outcome, 'nothing_found');
  assert.equal((await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_x', caller: PAID })).reason, 'names_another_organization');
  assert.equal(s.state.rows.length, 0);
});
