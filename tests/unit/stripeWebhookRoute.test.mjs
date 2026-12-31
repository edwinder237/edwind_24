// Run with: node --test tests/unit/stripeWebhookRoute.test.mjs
// Signed events through the real webhook route, one after the other as Stripe sends them: the signature check,
// the processing and the answer together. Only Stripe's own answer and the database are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Readable } from 'node:stream';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { stripeSubscription, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { STRIPE_SECRET_KEY: 'sk_test_made_up', STRIPE_WEBHOOK_SECRET: 'whsec_made_up', WORKOS_API_KEY: 'made_up' });
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

let store;
useAsSharedClient(() => store);
const { default: route, config } = await import('../../src/pages/api/webhooks/stripe.js');
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');

let atStripe; // what Stripe answers: a subscription, or an error
getStripe().subscriptions.retrieve = async () => {
  if (atStripe instanceof Error) throw atStripe;
  return structuredClone(atStripe);
};

function start(subscription) {
  atStripe = stripeSubscription(subscription);
  store = createSchemaDb({
    subscriptions: [{ ...subscriptionRow(), updatedAt: new Date('2026-01-01T00:00:00Z') }],
    subscription_plans: [{ id: 1, planId: 'professional', name: 'Professional', stripePriceId: 'price_pro' }]
  });
  return { row: () => store.tables.subscriptions[0], history: () => store.tables.subscription_history ?? [] };
}

/** Sends an event with a real signature, as a raw stream. The lines it logs are in `lines` */
async function send(type, { secret = process.env.STRIPE_WEBHOOK_SECRET, id = 'evt_1' } = {}) {
  const body = JSON.stringify({ id, object: 'event', type, data: { object: { id: 'sub_x', customer_email: 'person@example.test' } } });
  const signature = getStripe().webhooks.generateTestHeaderString({ payload: body, secret });
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', url: '/api/webhooks/stripe', headers: { 'stripe-signature': signature } });
  const res = makeRes();
  const lines = [];
  const { log, info, error } = console;
  const keep = (...parts) => lines.push(JSON.stringify(parts));
  Object.assign(console, { log: keep, info: keep, error: keep });
  try { await route.POST(req, res); } finally { Object.assign(console, { log, info, error }); }
  assert.doesNotMatch(lines.join(), /example\.test|whsec_/);
  return { status: res.statusCode, body: res.body, lines };
}

const UPDATED = 'customer.subscription.updated';

test('Stripe fails, then sends the event again, and once more: it is worked off once', async () => {
  const { row, history } = start({ status: 'past_due' });
  const answer = atStripe;
  atStripe = Object.assign(new Error('for person@example.test'), { type: 'StripeConnectionError' });

  assert.deepEqual([(await send(UPDATED)).status, row().status, history().length], [500, 'active', 0]);
  atStripe = answer;
  assert.deepEqual([(await send(UPDATED)).status, row().status, history().length], [200, 'past_due', 1]);
  assert.equal(history()[0].metadata.stripeEventId, 'evt_1');
  const after = structuredClone(store.tables);
  assert.equal((await send(UPDATED)).status, 200);
  assert.deepEqual(store.tables, after);
});

test('the database fails: nothing is half-written, and the next delivery finishes the work', async () => {
  const { row, history } = start({ status: 'past_due' });
  const { db } = store;
  store.db = { ...db, $transaction: async () => { throw Object.assign(new Error('for person@example.test'), { code: 'P1001' }); } };

  assert.deepEqual([(await send(UPDATED)).status, row().status, history().length], [500, 'active', 0]);
  store.db = db;
  assert.deepEqual([(await send(UPDATED)).status, row().status, history().length], [200, 'past_due', 1]);
});

test('the trial reminder, sent twice, writes one entry', async () => {
  const { row, history } = start({ status: 'trialing', trial_start: 1767225600, trial_end: 1768435200 });
  await send(UPDATED, { id: 'evt_0' });
  for (const id of ['evt_1', 'evt_1']) assert.equal((await send('customer.subscription.trial_will_end', { id })).status, 200);
  assert.deepEqual(history().map(({ eventType, toStatus }) => [eventType, toStatus]), [['synced', 'trialing'], ['trial_ending', 'trialing']]);
  assert.equal(row().status, 'trialing');
});

test('a wrong signature is refused before anything is read', async () => {
  const { row, history } = start({ status: 'past_due' });
  const { status, body } = await send(UPDATED, { secret: 'whsec_other' });
  assert.deepEqual([status, body, row().status, history().length], [400, { error: 'Invalid request' }, 'active', 0]);
  assert.equal(config.api.bodyParser, false);
});
