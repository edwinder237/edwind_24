// Run with: node --test tests/unit/webhookProcessor.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebhookProcessor, RetryableWebhookError } from '../../src/lib/stripe/webhookProcessor.js';
import { createFakeDb, stripeSubscription, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

const PLANS = {
  price_pro: { planId: 'professional', name: 'Professional' },
  price_ess: { planId: 'essential', name: 'Essential' }
};

// Builds a processor whose "Stripe" is a plain map of subscriptions by id
function setup({ rows = [], history = [], stripe = {} } = {}) {
  const { db, state } = createFakeDb({ rows, history });
  const changedOrganizations = [];
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async id => {
      const value = stripe[id];
      if (value instanceof Error) throw value;
      if (!value) {
        const error = new Error('No such subscription');
        error.code = 'resource_missing';
        throw error;
      }
      return value;
    },
    getPlanFromPriceId: async priceId => PLANS[priceId] || null,
    onOrganizationChanged: organizationId => changedOrganizations.push(organizationId),
    now: () => new Date('2026-06-01T00:00:00Z')
  });
  return { processor, state, stripe, changedOrganizations };
}

let eventCounter = 0;
function event(type, object) {
  eventCounter += 1;
  return { id: `evt_${eventCounter}`, type, data: { object } };
}

test('a status change in Stripe is written once, with one history entry', async () => {
  const { processor, state, changedOrganizations } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'past_due' }) }
  });

  const result = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(result.outcome, 'updated');
  assert.equal(state.rows[0].status, 'past_due');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].fromStatus, 'active');
  assert.equal(state.history[0].toStatus, 'past_due');
  assert.equal(state.history[0].changedBy, 'stripe_webhook');
  assert.deepEqual(changedOrganizations, ['org-1']);
});

test('a repeated event ends in the same state and adds no history', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'past_due' }) }
  });
  const repeated = event('customer.subscription.updated', { id: 'sub_x' });

  await processor.processEvent(repeated);
  const second = await processor.processEvent(repeated);
  const third = await processor.processEvent(repeated);

  assert.equal(second.outcome, 'unchanged');
  assert.equal(third.outcome, 'unchanged');
  assert.equal(state.rows[0].status, 'past_due');
  assert.equal(state.history.length, 1);
});

test('the state written is the one Stripe has now, not the copy in the event', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'active' }) }
  });

  // The event carries an old "past_due" copy; Stripe says the subscription is active again
  const result = await processor.processEvent(
    event('customer.subscription.updated', { id: 'sub_x', status: 'past_due' })
  );

  assert.equal(result.outcome, 'unchanged');
  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.history.length, 0);
});

test('a cancellation marks the row canceled and releases the subscription', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'canceled', canceled_at: 1780000000 }) }
  });

  await processor.processEvent(event('customer.subscription.deleted', { id: 'sub_x' }));

  assert.equal(state.rows[0].status, 'canceled');
  assert.equal(state.rows[0].stripeSubscriptionId, null);
  assert.equal(state.rows[0].stripePriceId, null);
  assert.equal(state.rows[0].canceledAt.getTime(), 1780000000 * 1000);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].eventType, 'canceled');
});

test('a late "updated" after "deleted" leaves the organization canceled', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'canceled' }) }
  });

  await processor.processEvent(event('customer.subscription.deleted', { id: 'sub_x' }));
  // Arrives late, with an old "active" copy and the organization in its metadata
  const late = await processor.processEvent(
    event('customer.subscription.updated', { id: 'sub_x', status: 'active', metadata: { organizationId: 'org-1' } })
  );

  assert.equal(late.outcome, 'ignored');
  assert.equal(late.reason, 'subscription_not_live');
  assert.equal(state.rows[0].status, 'canceled');
  assert.equal(state.rows[0].stripeSubscriptionId, null);
  assert.equal(state.history.length, 1);
});

test('with two subscriptions on one organization, only the one the row holds changes it', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ stripeSubscriptionId: 'sub_new' })],
    stripe: {
      sub_new: stripeSubscription({ id: 'sub_new', status: 'active' }),
      sub_old: stripeSubscription({ id: 'sub_old', status: 'canceled' }),
      sub_other: stripeSubscription({ id: 'sub_other', status: 'active' })
    }
  });

  const canceledOld = await processor.processEvent(event('customer.subscription.deleted', { id: 'sub_old' }));
  const lateCheckout = await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_other', metadata: { organizationId: 'org-1' } })
  );

  assert.equal(canceledOld.outcome, 'ignored');
  assert.equal(lateCheckout.outcome, 'ignored');
  assert.equal(lateCheckout.reason, 'row_holds_another_subscription');
  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_new');
  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.history.length, 0);
});

test('a completed checkout attaches a live subscription to a row that holds none', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: null, stripePriceId: null, canceledAt: new Date('2026-05-01T00:00:00Z'), planId: 'essential' })],
    stripe: { sub_x: stripeSubscription({ status: 'trialing', trial_start: 1767225600, trial_end: 1768435200 }) }
  });

  const result = await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x', customer: 'cus_1', metadata: { organizationId: 'org-1' } })
  );

  assert.equal(result.outcome, 'updated');
  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_x');
  assert.equal(state.rows[0].status, 'trialing');
  assert.equal(state.rows[0].planId, 'professional');
  assert.equal(state.rows[0].canceledAt, null);
  assert.equal(state.rows[0].trialEnd.getTime(), 1768435200 * 1000);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].eventType, 'checkout_completed');
  assert.equal(state.history[0].toPlanId, 'professional');
});

test('the organization is read from the subscription Stripe returns, not from the event', async () => {
  const { processor, state } = setup({
    rows: [
      subscriptionRow({ id: 1, organizationId: 'org-1', stripeSubscriptionId: null }),
      subscriptionRow({ id: 2, organizationId: 'org-2', stripeSubscriptionId: null })
    ],
    stripe: { sub_x: stripeSubscription({ metadata: { organizationId: 'org-1' } }) }
  });

  // The copies inside the events name another organization
  await processor.processEvent(
    event('customer.subscription.created', { id: 'sub_x', metadata: { organizationId: 'org-2' } })
  );
  await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x', metadata: { organizationId: 'org-2' } })
  );

  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_x');
  assert.equal(state.rows[1].stripeSubscriptionId, null);
});

test('the checkout session names the organization only when the subscription does not', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ stripeSubscriptionId: null })],
    stripe: { sub_x: stripeSubscription({ metadata: {} }) }
  });

  const fromSubscriptionEvent = await processor.processEvent(
    event('customer.subscription.created', { id: 'sub_x', metadata: { organizationId: 'org-1' } })
  );
  assert.equal(fromSubscriptionEvent.reason, 'no_matching_row');
  assert.equal(state.rows[0].stripeSubscriptionId, null);

  await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x', metadata: { organizationId: 'org-1' } })
  );
  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_x');
});

test('a subscription is not attached when the customer differs', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ stripeSubscriptionId: null, stripeCustomerId: 'cus_other' })],
    stripe: { sub_x: stripeSubscription() }
  });

  const result = await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x', metadata: { organizationId: 'org-1' } })
  );

  assert.equal(result.outcome, 'ignored');
  assert.equal(result.reason, 'customer_mismatch');
  assert.equal(state.rows[0].stripeSubscriptionId, null);
});

test('a canceled subscription is never attached', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ stripeSubscriptionId: null, status: 'active' })],
    stripe: { sub_x: stripeSubscription({ status: 'canceled' }) }
  });

  const result = await processor.processEvent(
    event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x', metadata: { organizationId: 'org-1' } })
  );

  assert.equal(result.outcome, 'ignored');
  assert.equal(result.reason, 'subscription_not_live');
  assert.equal(state.rows[0].stripeSubscriptionId, null);
  assert.equal(state.rows[0].status, 'active');
});

test('a status set by an admin is not replaced', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'suspended' })],
    stripe: { sub_x: stripeSubscription({ status: 'active' }) }
  });

  const result = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(result.outcome, 'unchanged');
  assert.equal(state.rows[0].status, 'suspended');
  assert.equal(state.history.length, 0);
});

test('a renewal moves the billing period without a history entry', async () => {
  const renewed = stripeSubscription();
  renewed.items.data[0].current_period_start = 1769904000;
  renewed.items.data[0].current_period_end = 1772323200;
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: { sub_x: renewed } });

  const result = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(result.outcome, 'updated');
  assert.equal(state.rows[0].currentPeriodEnd.getTime(), 1772323200 * 1000);
  assert.equal(state.history.length, 0);
});

test('the older data shape gives the same dates', async () => {
  const older = stripeSubscription({ current_period_start: 1769904000, current_period_end: 1772323200 });
  older.items.data[0] = { price: { id: 'price_pro', product: 'prod_pro' } };
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: { sub_x: older } });

  await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(state.rows[0].currentPeriodStart.getTime(), 1769904000 * 1000);
  assert.equal(state.rows[0].currentPeriodEnd.getTime(), 1772323200 * 1000);
});

test('a plan change is recorded', async () => {
  const downgraded = stripeSubscription();
  downgraded.items.data[0].price = { id: 'price_ess', product: 'prod_ess' };
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: { sub_x: downgraded } });

  await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(state.rows[0].planId, 'essential');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].eventType, 'plan_changed');
  assert.equal(state.history[0].fromPlanId, 'professional');
  assert.equal(state.history[0].toPlanId, 'essential');
});

test('an unknown price keeps the plan and is reported, not failed', async () => {
  const unknown = stripeSubscription({ status: 'past_due' });
  unknown.items.data[0].price = { id: 'price_unknown', product: 'prod_unknown' };
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: { sub_x: unknown } });

  const result = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.equal(result.outcome, 'updated');
  assert.equal(result.note, 'unknown_price');
  assert.equal(state.rows[0].planId, 'professional');
  assert.equal(state.rows[0].status, 'past_due');
});

test('a failed payment is read from the newer invoice shape', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'past_due' }) }
  });

  const result = await processor.processEvent(
    event('invoice.payment_failed', { id: 'in_1', parent: { subscription_details: { subscription: 'sub_x' } } })
  );

  assert.equal(result.outcome, 'updated');
  assert.equal(state.rows[0].status, 'past_due');
  assert.equal(state.history[0].eventType, 'payment_failed');
});

test('a successful payment after a failed one reactivates the row', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'past_due' })],
    stripe: { sub_x: stripeSubscription({ status: 'active' }) }
  });

  await processor.processEvent(event('invoice.paid', { id: 'in_2', subscription: 'sub_x' }));

  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.history[0].eventType, 'payment_succeeded');
  assert.equal(state.history[0].fromStatus, 'past_due');
});

test('an invoice with no subscription is ignored', async () => {
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: {} });

  const result = await processor.processEvent(event('invoice.paid', { id: 'in_3' }));

  assert.deepEqual(result, { outcome: 'ignored', reason: 'no_subscription_reference' });
  assert.equal(state.history.length, 0);
});

test('the trial reminder writes one valid entry, even when repeated', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'trialing', trialStart: new Date(1767225600 * 1000), trialEnd: new Date(1768435200 * 1000) })],
    stripe: { sub_x: stripeSubscription({ status: 'trialing', trial_start: 1767225600, trial_end: 1768435200 }) }
  });
  const reminder = event('customer.subscription.trial_will_end', { id: 'sub_x' });

  const first = await processor.processEvent(reminder);
  const second = await processor.processEvent(reminder);

  assert.equal(first.outcome, 'updated');
  assert.equal(second.outcome, 'unchanged');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].eventType, 'trial_ending');
  assert.equal(state.history[0].fromStatus, 'trialing');
  assert.equal(state.history[0].toStatus, 'trialing');
  assert.equal(state.history[0].metadata.trialEnd, 1768435200);
  assert.equal(state.rows[0].status, 'trialing');
});

test('a subscription Stripe does not know is ignored', async () => {
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: {} });

  const result = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));

  assert.deepEqual(result, { outcome: 'ignored', reason: 'subscription_not_found_in_stripe' });
  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.rows[0].stripeSubscriptionId, 'sub_x');
});

test('a subscription with no organization row is ignored', async () => {
  const { processor } = setup({
    rows: [],
    stripe: { sub_x: stripeSubscription({ metadata: { organizationId: 'org-none' } }) }
  });

  const result = await processor.processEvent(event('customer.subscription.created', { id: 'sub_x' }));

  assert.deepEqual(result, { outcome: 'ignored', reason: 'no_matching_row' });
});

test('an event type that is not handled is ignored', async () => {
  const { processor } = setup();

  const result = await processor.processEvent(event('customer.created', { id: 'cus_1' }));

  assert.deepEqual(result, { outcome: 'ignored', reason: 'unhandled_event_type' });
});

// Another request changes the row while Stripe is asked, the first `changes` times
function changingRow(changes) {
  const { db, state } = createFakeDb({ rows: [subscriptionRow()] });
  let asked = 0;
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async () => {
      asked += 1;
      if (asked <= changes) state.rows[0].updatedAt = new Date(Date.UTC(2026, 2, asked));
      return stripeSubscription({ status: 'past_due' });
    },
    getPlanFromPriceId: async priceId => PLANS[priceId] || null
  });
  return { state, asked: () => asked, run: () => processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' })) };
}

test('a failing Stripe request asks for a retry', async () => {
  const outage = new Error('connection reset');
  outage.type = 'StripeConnectionError';
  const { processor, state } = setup({ rows: [subscriptionRow()], stripe: { sub_x: outage } });

  await assert.rejects(
    processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' })),
    error => error instanceof RetryableWebhookError && error.code === 'StripeConnectionError'
  );
  assert.equal(state.history.length, 0);
});

test('a failing database write leaves nothing half-written', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow()],
    stripe: { sub_x: stripeSubscription({ status: 'past_due' }) }
  });
  state.failNextWrite = Object.assign(new Error('database unavailable'), { code: 'P1001' });

  await assert.rejects(processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' })));

  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.history.length, 0);

  // The retry Stripe sends afterwards succeeds
  const retry = await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }));
  assert.equal(retry.outcome, 'updated');
  assert.equal(state.rows[0].status, 'past_due');
  assert.equal(state.history.length, 1);
});

test('a row that changed between read and write is looked at again', async () => {
  for (const [changes, looks] of [[1, 2], [2, 3]]) {
    const { state, asked, run } = changingRow(changes);
    assert.equal((await run()).outcome, 'updated');
    assert.deepEqual([asked(), state.rows[0].status, state.history.length], [looks, 'past_due', 1]);
  }
});

test('a row that keeps changing asks for a retry after three looks and writes nothing', async () => {
  const { state, asked, run } = changingRow(Infinity);
  await assert.rejects(run(), error => error instanceof RetryableWebhookError && error.reason === 'row_changed_meanwhile');
  assert.deepEqual([asked(), state.rows[0].status, state.history.length], [3, 'active', 0]);
});

// Two events at once: the first asks Stripe, its answer is held back until the second is done
async function overlapping(rows, older, newer, types = ['customer.subscription.updated', 'customer.subscription.updated']) {
  const { db, state } = createFakeDb({ rows });
  let answerFirst;
  const held = new Promise(resolve => { answerFirst = resolve; });
  let asked = 0;
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async () => {
      asked += 1;
      if (asked > 1) return stripeSubscription(newer);
      await held;
      return stripeSubscription(older);
    },
    getPlanFromPriceId: async priceId => PLANS[priceId] || null
  });
  const [firstType, secondType] = types;
  const first = processor.processEvent(event(firstType, { id: 'sub_x' }));
  await processor.processEvent(event(secondType, { id: 'sub_x' }));
  answerFirst();
  await first;
  return state;
}

test('an older answer from Stripe that arrives late does not replace a newer one', async () => {
  const state = await overlapping([subscriptionRow()], { status: 'past_due' }, { status: 'active', cancel_at: 1769904000 });

  assert.equal(state.rows[0].status, 'active');
  assert.equal(state.rows[0].cancelAt.getTime(), 1769904000 * 1000);
  assert.equal(state.history.length, 0);
});

test('a subscription that ended is not attached again by an older answer', async () => {
  const holding = await overlapping([subscriptionRow()], { status: 'past_due' }, { status: 'canceled' });
  assert.deepEqual([holding.rows[0].status, holding.rows[0].stripeSubscriptionId], ['canceled', null]);
  assert.equal(holding.history.length, 1);

  // Nor when the row held none yet: Stripe is asked again once the row is known
  const { db, state } = createFakeDb({ rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: null })] });
  const answers = [stripeSubscription(), stripeSubscription({ status: 'canceled' })];
  const processor = createWebhookProcessor({ db, fetchSubscription: async () => answers.shift(), getPlanFromPriceId: async () => PLANS.price_pro });
  assert.deepEqual(await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' })), { outcome: 'ignored', reason: 'subscription_not_live' });
  assert.deepEqual([state.rows[0].status, state.rows[0].stripeSubscriptionId, state.history.length], ['canceled', null, 0]);
});

test('the events of one checkout, all at once, attach the subscription once', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: null })],
    stripe: { sub_x: stripeSubscription() }
  });

  const results = await Promise.all([
    processor.processEvent(event('checkout.session.completed', { id: 'cs_1', subscription: 'sub_x' })),
    processor.processEvent(event('customer.subscription.created', { id: 'sub_x' })),
    processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }))
  ]);

  assert.deepEqual(results.map(({ outcome }) => outcome).sort(), ['unchanged', 'unchanged', 'updated']);
  assert.deepEqual([state.rows[0].status, state.rows[0].stripeSubscriptionId], ['active', 'sub_x']);
  assert.equal(state.history.length, 1);
});

test('the same trial reminder twice at once writes one entry', async () => {
  const { processor, state } = setup({
    rows: [subscriptionRow({ status: 'trialing', trialStart: new Date(1767225600 * 1000), trialEnd: new Date(1768435200 * 1000) })],
    stripe: { sub_x: stripeSubscription({ status: 'trialing', trial_start: 1767225600, trial_end: 1768435200 }) }
  });
  const reminder = event('customer.subscription.trial_will_end', { id: 'sub_x' });

  await Promise.all([processor.processEvent(reminder), processor.processEvent(reminder)]);

  assert.deepEqual(state.history.map(({ eventType }) => eventType), ['trial_ending']);
});

test('a subscription that another event attached while Stripe was asked is still brought in line', async () => {
  const { db, state } = createFakeDb({ rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: null })] });
  let asked = 0;
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async () => {
      asked += 1;
      if (asked === 1) await db.subscriptions.updateMany({ where: { id: 1 }, data: { status: 'active', stripeSubscriptionId: 'sub_x' } });
      return stripeSubscription({ status: 'past_due' });
    },
    getPlanFromPriceId: async priceId => PLANS[priceId] || null
  });

  assert.equal((await processor.processEvent(event('customer.subscription.updated', { id: 'sub_x' }))).outcome, 'updated');
  assert.deepEqual([state.rows[0].status, state.rows[0].stripeSubscriptionId], ['past_due', 'sub_x']);
});
