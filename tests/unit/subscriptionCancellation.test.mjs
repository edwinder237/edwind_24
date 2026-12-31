// Run with: node --test tests/unit/subscriptionCancellation.test.mjs
// Stripe and the database are stand-ins: no network, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createSubscriptionCancellation } from '../../src/lib/stripe/subscriptionCancellation.js';
import { createWebhookProcessor } from '../../src/lib/stripe/webhookProcessor.js';
import { rowIsScheduledToEnd, scheduledCancellation } from '../../src/lib/stripe/stripeShapes.js';
import { createFakeDb, stripeSubscription, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

// What carries no environment at Stripe is production's
process.env.NODE_ENV = 'production';
process.env.VERCEL_ENV = 'production';

const PERIOD_END = 1769904000;
const END = new Date(PERIOD_END * 1000);
const WHO = { organizationId: 'org-1', userId: 'user-1' };

// Holds one subscription and changes it the way Stripe does
function fakeStripe(overrides = {}) {
  const stripe = { subscription: stripeSubscription({ cancel_at_period_end: false, ...overrides }), updates: [], fail: {}, ids: [] };
  const maybeFail = async name => {
    const error = stripe.fail[name];
    delete stripe.fail[name];
    if (error) throw error;
  };
  stripe.api = {
    retrieve: async id => {
      stripe.ids.push(id);
      await maybeFail('retrieve');
      return structuredClone(stripe.subscription);
    },
    update: async (id, params) => {
      stripe.ids.push(id);
      await maybeFail('update');
      stripe.updates.push(params);
      if (params.cancel_at_period_end === true) Object.assign(stripe.subscription, { cancel_at_period_end: true, cancel_at: PERIOD_END });
      if (params.cancel_at_period_end === false) Object.assign(stripe.subscription, { cancel_at_period_end: false, cancel_at: null });
      if (params.cancel_at === '') stripe.subscription.cancel_at = null;
      await maybeFail('afterUpdate');
      return structuredClone(stripe.subscription);
    }
  };
  return stripe;
}

function setup({ row = {}, stripe = {}, rows, history } = {}) {
  const { db, state } = createFakeDb({ rows: rows || [subscriptionRow(row)], history });
  const remote = fakeStripe(stripe);
  const refreshed = [];
  const service = createSubscriptionCancellation({ db, stripeSubscriptions: remote.api, onOrganizationChanged: id => refreshed.push(id) });
  const webhook = createWebhookProcessor({ db, fetchSubscription: remote.api.retrieve, getPlanFromPriceId: async () => ({ planId: 'professional' }) });
  const event = type => webhook.processEvent({ id: 'evt_1', type, data: { object: { id: 'sub_x' } } });
  return { service, state, stripe: remote, refreshed, event };
}

const quiet = async run => {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.map(part => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  try {
    return { result: await run(), lines };
  } finally {
    console.error = original;
  }
};

test('a subscription that is marked as somebody else\'s is neither ended nor taken up again', async () => {
  for (const metadata of [{ organizationId: 'org-2' }, { organizationId: 'org-1', environment: 'preview' }]) {
    for (const [step, scheduled] of [['schedule', {}], ['undo', { cancel_at_period_end: true, cancel_at: PERIOD_END }]]) {
      const { service, state, stripe } = setup({ stripe: { metadata, ...scheduled }, row: { cancelAt: scheduled.cancel_at ? END : null } });
      const before = structuredClone(state.rows);
      const { status, body } = await service[step](WHO);
      assert.deepEqual([status, body.success, stripe.updates, state.history], [409, false, [], []], step);
      assert.match(body.message, /marked as another organization's or another environment's\. Nothing was changed/);
      assert.deepEqual(state.rows, before);
    }
  }
});

test('cancel: Stripe is asked, the date is stored, one history entry says who asked', async () => {
  const { service, state, stripe, refreshed } = setup();
  const { status, body } = await service.schedule(WHO);
  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.deepEqual(body.cancelAt, END);
  assert.deepEqual(stripe.updates, [{ cancel_at_period_end: true }]);
  assert.deepEqual(state.rows[0].cancelAt, END);
  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_x');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].eventType, 'cancellation_scheduled');
  assert.equal(state.history[0].changedBy, 'user-1');
  assert.ok(refreshed.includes('org-1'));
});

test('cancel: a trial stays a trial in the history', async () => {
  const { service, state } = setup({ row: { status: 'trialing' }, stripe: { status: 'trialing' } });
  await service.schedule(WHO);
  assert.equal(state.rows[0].status, 'trialing');
  assert.deepEqual([state.history[0].fromStatus, state.history[0].toStatus], ['trialing', 'trialing']);
});

test('reactivate: the date is cleared and one history entry is written', async () => {
  const { service, state, stripe } = setup();
  await service.schedule(WHO);
  const { status, body } = await service.undo(WHO);
  assert.deepEqual([status, body.success], [200, true]);
  assert.deepEqual(stripe.updates[1], { cancel_at_period_end: false });
  assert.equal(state.rows[0].cancelAt, null);
  assert.deepEqual(state.history.map(entry => entry.eventType), ['cancellation_scheduled', 'reactivated']);
});

test('reactivate: an end set as a date elsewhere is cleared as a date', async () => {
  const { service, state, stripe } = setup({ stripe: { cancel_at: PERIOD_END } });
  assert.equal((await service.undo(WHO)).status, 200);
  assert.deepEqual(stripe.updates, [{ cancel_at: '' }]);
  assert.equal(state.rows[0].cancelAt, null);
});

test('the route and the webhook store the same thing, in either order', async () => {
  const route = setup();
  await route.service.schedule(WHO);
  const afterRoute = structuredClone(route.state.rows[0]);
  assert.equal((await route.event('customer.subscription.updated')).outcome, 'unchanged');
  assert.deepEqual(route.state.rows[0], afterRoute);

  const webhookFirst = setup({ stripe: { cancel_at: PERIOD_END, cancel_at_period_end: true } });
  assert.equal((await webhookFirst.event('customer.subscription.updated')).outcome, 'updated');
  assert.deepEqual(webhookFirst.state.rows[0].cancelAt, afterRoute.cancelAt);

  await route.service.undo(WHO);
  assert.equal((await route.event('customer.subscription.updated')).outcome, 'unchanged');
  assert.equal(route.state.rows[0].cancelAt, null);
  assert.equal(route.state.history.length, 2);
});

test('an end marked without a date is read as the end of the period, by both', async () => {
  const subscription = { cancel_at: null, cancel_at_period_end: true };
  const { service, state, event } = setup({ stripe: subscription });
  await service.schedule(WHO);
  assert.deepEqual(state.rows[0].cancelAt, END);
  assert.equal((await event('customer.subscription.updated')).outcome, 'unchanged');
});

test('Stripe accepts and our save fails: the answer says so, and a repeat finishes the job once', async () => {
  for (const action of ['schedule', 'undo']) {
    const start = action === 'undo' ? { row: { cancelAt: END }, stripe: { cancel_at: PERIOD_END, cancel_at_period_end: true } } : {};
    const { service, state, stripe } = setup(start);
    state.failNextWrite = Object.assign(new Error('secret detail'), { code: 'P1001' });
    const { result, lines } = await quiet(() => service[action](WHO));
    assert.equal(result.status, 500);
    assert.equal(result.body.success, false);
    assert.equal(result.body.stripeUpdated, true);
    assert.match(result.body.message, /Stripe has accepted .* but we could not save it here\. You can safely try again/);
    assert.doesNotMatch(result.body.message + lines.join(), /secret detail/);
    assert.equal(state.history.length, 0);

    assert.equal((await service[action](WHO)).status, 200);
    assert.equal(stripe.updates.length, 1, 'Stripe is not asked a second time');
    assert.deepEqual(state.rows[0].cancelAt, action === 'undo' ? null : END);
    assert.equal(state.history.length, 1);
  }
});

test('repeating a finished cancellation changes nothing and adds no history', async () => {
  const { service, state, stripe } = setup();
  await service.schedule(WHO);
  const again = await service.schedule(WHO);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.cancelAt, END);
  assert.equal(stripe.updates.length, 1);
  assert.equal(state.history.length, 1);
});

test('the history entry and the date are stored together or not at all', async () => {
  const { service, state } = setup({ rows: [subscriptionRow()] });
  const push = state.history.push;
  state.history.push = () => { throw new Error('history down'); };
  const { result } = await quiet(() => service.schedule(WHO));
  state.history.push = push;
  assert.equal(result.status, 500);
  assert.equal(state.rows[0].cancelAt, null);
});

test('Stripe refuses: nothing is stored and the answer says nothing changed', async () => {
  const { service, state, stripe } = setup();
  stripe.fail.update = Object.assign(new Error('card detail'), { type: 'StripeInvalidRequestError' });
  const { result } = await quiet(() => service.schedule(WHO));
  assert.equal(result.status, 502);
  assert.match(result.body.message, /Nothing was changed/);
  assert.equal(state.rows[0].cancelAt, null);
  assert.equal(state.history.length, 0);
});

test('the answer from Stripe is lost: the message does not claim either way, and a repeat is right', async () => {
  const { service, state, stripe } = setup();
  stripe.fail.afterUpdate = Object.assign(new Error('timeout'), { type: 'StripeConnectionError' });
  const { result } = await quiet(() => service.schedule(WHO));
  assert.equal(result.status, 502);
  assert.match(result.body.message, /may or may not have been made/);
  assert.equal((await service.schedule(WHO)).status, 200);
  assert.equal(stripe.updates.length, 1);
  assert.deepEqual(state.rows[0].cancelAt, END);
  assert.equal(state.history.length, 1);
});

test('Stripe cannot be read, or does not know the subscription: nothing is changed', async () => {
  for (const [error, status] of [[{ type: 'StripeConnectionError' }, 502], [{ code: 'resource_missing' }, 409]]) {
    const { service, state, stripe } = setup();
    stripe.fail.retrieve = Object.assign(new Error('x'), error);
    const { result } = await quiet(() => service.schedule(WHO));
    assert.equal(result.status, status);
    assert.match(result.body.message, /Nothing was changed/);
    assert.equal(stripe.updates.length, 0);
    assert.equal(state.rows[0].cancelAt, null);
  }
});

test('a subscription that really ended can be neither cancelled nor reactivated', async () => {
  for (const action of ['schedule', 'undo']) {
    const { service, state, stripe, refreshed } = setup({ row: { cancelAt: END }, stripe: { status: 'canceled', cancel_at: PERIOD_END } });
    const { status, body } = await service[action](WHO);
    assert.equal(status, 409);
    assert.match(body.message, /already ended/);
    assert.equal(stripe.updates.length, 0);
    assert.equal(state.history.length, 0);
    assert.deepEqual(refreshed, ['org-1'], 'the next read checks with Stripe');
  }
});

test('after a real end the row is not shown as scheduled, and a new subscription starts clean', async () => {
  const { service, state, stripe, event } = setup();
  await service.schedule(WHO);
  assert.equal(rowIsScheduledToEnd(state.rows[0]), true);
  Object.assign(stripe.subscription, { status: 'canceled', canceled_at: PERIOD_END });
  await event('customer.subscription.deleted');
  assert.equal(state.rows[0].status, 'canceled');
  assert.equal(rowIsScheduledToEnd(state.rows[0]), false);

  Object.assign(stripe.subscription, { status: 'active', canceled_at: null, cancel_at: null, cancel_at_period_end: false });
  await event('customer.subscription.created');
  assert.equal(state.rows[0].cancelAt, null);
  assert.equal(rowIsScheduledToEnd(state.rows[0]), false);
});

test('without a scheduled end, a subscription or a Stripe id there is nothing to do', async () => {
  const running = setup();
  assert.equal((await running.service.undo(WHO)).status, 400);
  assert.equal(running.state.history.length, 0);
  assert.equal((await setup({ rows: [] }).service.schedule(WHO)).status, 404);
  const manual = setup({ row: { stripeSubscriptionId: null } });
  assert.equal((await manual.service.schedule(WHO)).status, 400);
  assert.deepEqual(manual.stripe.ids, []);
});

test('only the caller\'s own organization is read and changed', async () => {
  const other = subscriptionRow({ id: 2, organizationId: 'org-2', stripeCustomerId: 'cus_2', stripeSubscriptionId: 'sub_other' });
  const { service, state, stripe } = setup({ rows: [other, subscriptionRow()] });
  await service.schedule(WHO);
  assert.deepEqual([...new Set(stripe.ids)], ['sub_x']);
  assert.equal(state.rows.find(row => row.id === 2).cancelAt, null);
  assert.ok(state.history.every(entry => entry.subscriptionId === 1));
});

test('a stored date counts as scheduled only on a live row', () => {
  assert.equal(rowIsScheduledToEnd(subscriptionRow({ cancelAt: END })), true);
  assert.equal(rowIsScheduledToEnd(subscriptionRow({ cancelAt: END, status: 'canceled' })), false);
  assert.equal(rowIsScheduledToEnd(subscriptionRow({ cancelAt: END, stripeSubscriptionId: null })), false);
  assert.equal(rowIsScheduledToEnd(subscriptionRow()), false);
  assert.equal(rowIsScheduledToEnd(null), false);
});

test('cancelling when an end is already set at Stripe keeps that date and names it', async () => {
  const { service, state, stripe } = setup({ stripe: { cancel_at: 1772323200 } }); // 2026-03-01, a month after the period
  const { status, body } = await service.schedule(WHO);
  assert.equal(status, 200);
  assert.equal(body.message, 'Subscription will be cancelled on 2026-03-01');
  assert.deepEqual(body.cancelAt, new Date(1772323200 * 1000));
  assert.deepEqual(state.rows[0].cancelAt, body.cancelAt);
  assert.equal(stripe.updates.length, 0);
});

test('Stripe answers without making the change: nothing is stored or claimed', async () => {
  const cancel = setup();
  cancel.stripe.api.update = async () => structuredClone(cancel.stripe.subscription);
  const cancelled = await cancel.service.schedule(WHO);
  assert.equal(cancelled.status, 502);
  assert.match(cancelled.body.message, /did not confirm the cancellation/);
  assert.equal(cancel.state.rows[0].cancelAt, null);
  assert.equal(cancel.state.history.length, 0);

  const undo = setup({ row: { cancelAt: END }, stripe: { cancel_at: PERIOD_END, cancel_at_period_end: true } });
  undo.stripe.api.update = async () => structuredClone(undo.stripe.subscription);
  const undone = await undo.service.undo(WHO);
  assert.equal(undone.status, 502);
  assert.match(undone.body.message, /did not confirm the reactivation/);
  assert.deepEqual(undo.state.rows[0].cancelAt, END);
  assert.equal(undo.state.history.length, 0);
});

// Runs `meanwhile` once, after the first request's change at Stripe and before it stores anything
function interrupt(stripe, meanwhile) {
  const update = stripe.api.update;
  stripe.api.update = async (...args) => {
    stripe.api.update = update;
    const answer = await update(...args);
    await meanwhile();
    return answer;
  };
}

test('a cancel overtaken by a reactivate stores the newer state, and the other way round', async () => {
  const first = setup();
  interrupt(first.stripe, async () => assert.equal((await first.service.undo({ ...WHO, userId: 'user-2' })).status, 200));
  first.state.rows[0].cancelAt = END; // so that the second person has something to take back
  const cancelled = await first.service.schedule(WHO);
  assert.equal(cancelled.status, 409);
  assert.match(cancelled.body.message, /reactivated at the same moment, so it will continue/);
  assert.equal(first.state.rows[0].cancelAt, null);
  assert.deepEqual(first.state.history.map(entry => [entry.eventType, entry.changedBy]), [['reactivated', 'user-2']]);

  const second = setup({ row: { cancelAt: END }, stripe: { cancel_at: PERIOD_END, cancel_at_period_end: true } });
  interrupt(second.stripe, async () => assert.equal((await second.service.schedule({ ...WHO, userId: 'user-2' })).status, 200));
  const undone = await second.service.undo(WHO);
  assert.equal(undone.status, 409);
  assert.match(undone.body.message, /cancelled at the same moment, so it will end on 2026-02-01/);
  assert.deepEqual(second.state.rows[0].cancelAt, END);
  assert.deepEqual(second.state.history.map(entry => entry.changedBy), ['user-2']);
});

test('a row changed for another reason is read again and the request still succeeds', async () => {
  const { service, state, stripe } = setup();
  interrupt(stripe, async () => { Object.assign(state.rows[0], { status: 'past_due', updatedAt: new Date('2026-01-05T00:00:00Z') }); });
  assert.equal((await service.schedule(WHO)).status, 200);
  assert.deepEqual(state.rows[0].cancelAt, END);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].fromStatus, 'past_due');
});

test('a row that now holds another subscription, or one that ended, is left alone', async () => {
  const replaced = setup();
  interrupt(replaced.stripe, async () => { Object.assign(replaced.state.rows[0], { stripeSubscriptionId: 'sub_new', updatedAt: new Date('2026-01-05T00:00:00Z') }); });
  const { result } = await quiet(() => replaced.service.schedule(WHO));
  assert.equal(result.status, 500);
  assert.equal(replaced.state.rows[0].cancelAt, null);

  const ended = setup();
  interrupt(ended.stripe, async () => {
    ended.stripe.subscription.status = 'canceled';
    ended.state.rows[0].updatedAt = new Date('2026-01-05T00:00:00Z');
  });
  assert.equal((await quiet(() => ended.service.schedule(WHO))).result.status, 500);
  assert.equal(ended.state.rows[0].cancelAt, null);
  assert.equal((await ended.service.schedule(WHO)).status, 409);
});

test('a row that never stops changing ends in an honest answer, not in a loop', async () => {
  const { service, state, stripe } = setup();
  const retrieve = stripe.api.retrieve;
  let reads = 0;
  stripe.api.retrieve = async id => {
    reads += 1;
    state.rows[0] = { ...state.rows[0], updatedAt: new Date(Date.UTC(2026, 0, 10) + reads * 1000) };
    return retrieve(id);
  };
  const { result } = await quiet(() => service.schedule(WHO));
  assert.equal(result.status, 500);
  assert.equal(result.body.stripeUpdated, true);
  assert.ok(reads <= 4);
  assert.equal(state.history.length, 0);
});

test('scheduledCancellation reads the date, then the period, else nothing', () => {
  assert.deepEqual(scheduledCancellation(stripeSubscription({ cancel_at_period_end: true })), END);
  assert.equal(scheduledCancellation({ cancel_at_period_end: true }), null);
  assert.equal(scheduledCancellation(stripeSubscription({ cancel_at_period_end: 'yes' })), null);
  assert.deepEqual(scheduledCancellation(stripeSubscription({ cancel_at: 1767225600 })), new Date(1767225600 * 1000));
  assert.equal(scheduledCancellation(stripeSubscription({ cancel_at_period_end: false })), null);
  assert.equal(scheduledCancellation(null), null);
});

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => readFileSync(`${root}${path}`, 'utf8');

test('the routes stay with those who manage billing and take the organization from the session', () => {
  for (const [name, call] of [['cancel', 'schedule'], ['reactivate', 'undo']]) {
    const source = read(`src/pages/api/subscriptions/${name}.js`);
    assert.match(source, /scope: 'admin'/);
    assert.match(source, /const \{ organizationId, userId \} = req\.orgContext;/);
    assert.ok(source.includes(`subscriptionCancellation.${call}({ organizationId, userId })`));
    assert.doesNotMatch(source, /req\.(body|query)/);
  }
});

test('no code reads or writes a column the subscriptions table does not have', () => {
  assert.doesNotMatch(read('prisma/schema.prisma'), /cancelAtPeriodEnd/);
  const index = read('src/pages/api/subscriptions/index.js');
  assert.match(index, /cancelAtPeriodEnd: Boolean\(cancelAt\),/);
  assert.doesNotMatch(index, /subscription\.cancelAtPeriodEnd/);
  // One place stores it; the sync, the return from a checkout and the check on page load go through it
  assert.match(read('src/lib/stripe/webhookProcessor.js'), /cancelAt: scheduledCancellation\(subscription\)/);
  for (const path of ['src/pages/api/subscriptions/sync.js', 'src/pages/api/subscriptions/verify-checkout.js']) {
    const source = read(path);
    assert.match(source, /await organizationSync\./);
    assert.doesNotMatch(source, /subscriptions\.(create|update|updateMany|upsert)\(/);
  }
  assert.match(read('src/lib/features/subscriptionService.js'), /await organizationSync\.syncOrganization\(/);
});
