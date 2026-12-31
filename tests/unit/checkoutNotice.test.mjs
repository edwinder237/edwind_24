// Run with: node --test tests/unit/checkoutNotice.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UNCHECKED, UNFINISHED, billingTabAddress, checkoutNoticeText, rememberCheckoutNotice, rememberedCheckoutNotice } from '../../src/utils/checkoutNotice.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = path => readFileSync(`${root}${path}`, 'utf8');

test('both warnings ask the person not to pay again, and neither claims success', () => {
  assert.match(checkoutNoticeText(UNCHECKED), /^Your payment could not be checked yet\./);
  assert.match(checkoutNoticeText(UNFINISHED), /^Your subscription could not be set up here yet\./);
  for (const kind of [UNCHECKED, UNFINISHED]) {
    assert.match(checkoutNoticeText(kind), /do not pay again/);
    assert.doesNotMatch(checkoutNoticeText(kind), /success|received|thank/i);
  }
  for (const nothing of [null, undefined, '', 'success']) assert.equal(checkoutNoticeText(nothing), null);
});

test('opening the billing tab never syncs, whatever its address says; the button does', () => {
  const card = read('src/sections/apps/organization/SubscriptionCard.js');
  const onOpen = card.slice(card.indexOf('useEffect(() => {'), card.indexOf('}, []);'));
  assert.match(onOpen, /setCheckoutNotice\(checkoutStatus\);/);
  assert.match(onOpen, /fetchSubscription\(\);/);
  assert.doesNotMatch(onOpen, /finishCheckout|syncSubscription|subscriptions\/sync/);
  assert.match(card, /onClick=\{finishCheckout\}/);
});

test('the warning shows with and without a stored subscription', () => {
  const card = read('src/sections/apps/organization/SubscriptionCard.js');
  assert.match(card, /\{checkoutWarning \|\| \(/);
  assert.match(card, /\{checkoutWarning\}/);
});

function memory() {
  const values = new Map();
  return () => ({ getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) });
}

test('an unconfirmed payment is remembered until it is settled, and only as one of the two kinds', () => {
  const storage = memory();
  assert.equal(rememberedCheckoutNotice(storage), null);
  for (const kind of [UNCHECKED, UNFINISHED]) {
    rememberCheckoutNotice(kind, storage);
    assert.equal(rememberedCheckoutNotice(storage), kind);
  }
  rememberCheckoutNotice(null, storage);
  assert.equal(rememberedCheckoutNotice(storage), null);
  storage().setItem('checkout_unconfirmed', 'something else');
  assert.equal(rememberedCheckoutNotice(storage), null);
});

test('a browser without storage is no error', () => {
  const blocked = () => { throw new Error('denied'); };
  rememberCheckoutNotice(UNCHECKED, blocked);
  assert.equal(rememberedCheckoutNotice(blocked), null);
});

test('the way back opens the billing tab with the same warning', () => {
  assert.equal(billingTabAddress(UNCHECKED), '/organization-settings?tab=billing&checkout=unchecked');
  assert.equal(billingTabAddress(UNFINISHED), '/organization-settings?tab=billing&checkout=unfinished');
});

test('the payment page asks first when a payment is not confirmed, and the sync or a success settles it', () => {
  const page = read('src/pages/checkout-required.js');
  assert.match(page, /const kind = rememberedCheckoutNotice\(\);\s+if \(kind\) \{[\s\S]{0,80}setLoading\(false\);\s+return;\s+\}\s+redirectToCheckout\(\);/);
  const card = read('src/sections/apps/organization/SubscriptionCard.js');
  assert.match(card, /rememberCheckoutNotice\(checkoutStatus\);/);
  assert.match(card, /synced = true;\s+setCheckoutNotice\(null\);\s+rememberCheckoutNotice\(null\);/);
  assert.match(read('src/components/AuthGuard.js'), /checkout === 'success'\) \{[\s\S]{0,140}rememberCheckoutNotice\(null\);/);
});
