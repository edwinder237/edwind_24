// Run with: node --test tests/unit/checkoutNotice.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UNCHECKED, UNFINISHED, checkoutNoticeText, keepsBillingTabOpen } from '../../src/utils/checkoutNotice.js';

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

test('only an unchecked payment keeps the billing tab open, and never for a suspended organization', () => {
  for (const status of ['active', 'trialing', 'canceled', undefined]) assert.equal(keepsBillingTabOpen('unchecked', status), true);
  assert.equal(keepsBillingTabOpen('unchecked', 'suspended'), false);
  for (const checkout of ['success', undefined, '', ['unchecked']]) assert.equal(keepsBillingTabOpen(checkout, 'canceled'), false);
});

test('both gates ask before they send a person away', () => {
  const guard = read('src/components/AuthGuard.js');
  const away = [guard.indexOf("window.location.href = '/subscription-inactive'"), guard.indexOf("window.location.href = '/checkout-required'")];
  const asked = [guard.indexOf('keepsBillingTabOpen(router.query.checkout'), guard.lastIndexOf('keepsBillingTabOpen(router.query.checkout')];
  assert.ok(asked[0] < away[0] && away[0] < asked[1] && asked[1] < away[1]);
});

test('the billing tab shows the warning with and without a stored subscription, and syncs only on request when unchecked', () => {
  const card = read('src/sections/apps/organization/SubscriptionCard.js');
  assert.match(card, /if \(checkoutStatus === 'success'\) \{[\s\S]{0,120}finishCheckout\(\);/);
  const unchecked = card.slice(card.indexOf('checkoutStatus === UNCHECKED'), card.indexOf('} else {', card.indexOf('checkoutStatus === UNCHECKED')));
  assert.match(unchecked, /setCheckoutNotice\(UNCHECKED\);/);
  assert.doesNotMatch(unchecked, /finishCheckout|syncSubscription/);
  assert.match(card, /onClick=\{finishCheckout\}/);
  assert.match(card, /\{checkoutWarning \|\| \(/);
  assert.match(card, /\{checkoutWarning\}/);
});
