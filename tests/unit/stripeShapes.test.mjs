// Run with: node --test tests/unit/stripeShapes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dateFromUnix,
  invoiceSubscriptionId,
  stripeId,
  subscriptionPeriod,
  subscriptionPrice
} from '../../src/lib/stripe/stripeShapes.js';

test('a Stripe reference is read from a string or an expanded object', () => {
  assert.equal(stripeId('sub_1'), 'sub_1');
  assert.equal(stripeId({ id: 'sub_2' }), 'sub_2');
  assert.equal(stripeId(null), null);
  assert.equal(stripeId(''), null);
  assert.equal(stripeId({}), null);
});

test('unix seconds become a date, anything else becomes null', () => {
  assert.equal(dateFromUnix(1767225600).toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(dateFromUnix(undefined), null);
  assert.equal(dateFromUnix(null), null);
  assert.equal(dateFromUnix(NaN), null);
});

test('the billing period is read from the subscription (older shape)', () => {
  const period = subscriptionPeriod({ current_period_start: 1767225600, current_period_end: 1769904000 });
  assert.equal(period.start.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(period.end.toISOString(), '2026-02-01T00:00:00.000Z');
});

test('the billing period is read from the first item (newer shape)', () => {
  const period = subscriptionPeriod({
    items: { data: [{ current_period_start: 1767225600, current_period_end: 1769904000 }] }
  });
  assert.equal(period.start.toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(period.end.toISOString(), '2026-02-01T00:00:00.000Z');
});

test('a missing billing period gives nulls, never an invalid date', () => {
  assert.deepEqual(subscriptionPeriod({ items: { data: [{}] } }), { start: null, end: null });
  assert.deepEqual(subscriptionPeriod({}), { start: null, end: null });
});

test('price and product are read from the first item', () => {
  assert.deepEqual(
    subscriptionPrice({ items: { data: [{ price: { id: 'price_1', product: 'prod_1' } }] } }),
    { priceId: 'price_1', productId: 'prod_1' }
  );
  assert.deepEqual(subscriptionPrice({}), { priceId: null, productId: null });
});

test('the invoice subscription is read from either place', () => {
  assert.equal(invoiceSubscriptionId({ subscription: 'sub_old' }), 'sub_old');
  assert.equal(invoiceSubscriptionId({ subscription: { id: 'sub_obj' } }), 'sub_obj');
  assert.equal(
    invoiceSubscriptionId({ parent: { subscription_details: { subscription: 'sub_new' } } }),
    'sub_new'
  );
  assert.equal(invoiceSubscriptionId({ parent: { subscription_details: {} } }), null);
  assert.equal(invoiceSubscriptionId({}), null);
});
