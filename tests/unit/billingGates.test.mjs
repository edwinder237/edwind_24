// Run with: node --test tests/unit/billingGates.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkoutRedirect, endedSubscriptionRedirect, lockedPage } from '../../src/utils/billingGates.js';

const read = path => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const at = (pathname, query = {}) => ({ pathname, query });
const PROJECTS = at('/projects');
const back = checkout => at('/organization-settings', { tab: 'billing', checkout });
const UNPAID = { status: 'active', requiresCheckout: true };
const NOTICES = ['unchecked', 'unfinished'];

test('an ended subscription goes to its page, a running one stays', () => {
  for (const status of ['canceled', 'suspended']) assert.equal(endedSubscriptionRedirect({ status }, PROJECTS), '/subscription-inactive');
  for (const status of ['active', 'trialing', 'past_due', 'incomplete']) assert.equal(endedSubscriptionRedirect({ status }, PROJECTS), null);
  assert.equal(endedSubscriptionRedirect(null, PROJECTS), null);
  assert.equal(endedSubscriptionRedirect({ status: 'canceled', ownerBypass: true }, PROJECTS), null);
});

test('an organization that has not paid goes to the payment page', () => {
  assert.equal(checkoutRedirect(UNPAID, PROJECTS), '/checkout-required');
  assert.equal(checkoutRedirect(UNPAID, PROJECTS, { checkoutCompleted: true }), null);
  assert.equal(checkoutRedirect({ status: 'active', requiresCheckout: false }, PROJECTS), null);
  assert.equal(checkoutRedirect(null, PROJECTS), null);
  for (const status of ['canceled', 'suspended']) assert.equal(checkoutRedirect({ status, requiresCheckout: true }, PROJECTS), null);
});

test('both gates let the billing tab say that a payment is not checked or set up yet', () => {
  for (const checkout of NOTICES) {
    assert.equal(checkoutRedirect(UNPAID, back(checkout)), null);
    assert.equal(endedSubscriptionRedirect({ status: 'canceled' }, back(checkout)), null);
    assert.equal(endedSubscriptionRedirect({ status: 'suspended' }, back(checkout)), '/subscription-inactive');
  }
});

test('the same words in the address of any other page, or another value, open nothing', () => {
  const others = NOTICES.flatMap(checkout => [
    at('/projects', { tab: 'billing', checkout }),
    at('/organization-settings', { checkout }),
    at('/organization-settings', { tab: 'usage', checkout })
  ]);
  for (const route of [...others, back('success'), back(undefined), back(['unchecked'])]) {
    assert.equal(checkoutRedirect(UNPAID, route), '/checkout-required', JSON.stringify(route));
    assert.equal(endedSubscriptionRedirect({ status: 'canceled' }, route), '/subscription-inactive', JSON.stringify(route));
  }
});

test('the billing of an organization doesn\'t close the owner console, and only that opens', () => {
  for (const status of ['canceled', 'suspended', 'active']) {
    const theirs = { status, requiresCheckout: true, consoleOpen: true };
    for (const path of ['/internal', '/internal/organizations', '/internal/organizations/[id]']) {
      assert.deepEqual([endedSubscriptionRedirect(theirs, at(path)), checkoutRedirect(theirs, at(path))], [null, null], path);
      const others = { ...theirs, consoleOpen: undefined };
      assert.notDeepEqual([endedSubscriptionRedirect(others, at(path)), checkoutRedirect(others, at(path))], [null, null], `${path}, somebody else`);
    }
    for (const path of ['/projects', '/internals', '/organization-settings']) {
      assert.notDeepEqual([endedSubscriptionRedirect(theirs, at(path)), checkoutRedirect(theirs, at(path))], [null, null], path);
    }
  }
});

test('AuthGuard follows both answers, and only a finished checkout is remembered', () => {
  const guard = readFileSync(fileURLToPath(new URL('../../src/components/AuthGuard.js', import.meta.url)), 'utf8');
  assert.match(guard, /const target = endedSubscriptionRedirect\(user\.subscription, router\);\s+if \(target\) window\.location\.href = target;/);
  assert.match(guard, /const target = checkoutRedirect\(user\.subscription, router, \{ checkoutCompleted \}\);\s+if \(target\) window\.location\.href = target;/);
  assert.equal(guard.split("sessionStorage.setItem('checkout_completed'").length, 2);
  assert.doesNotMatch(guard, /checkout-required|subscription-inactive'/);
});

test('the locked page offers payment to an administrator, and tells everybody else who can pay', () => {
  const page = (role, status = 'canceled') => lockedPage({ role, subscription: { status } });
  for (const role of ['admin', 'Admin', 'owner', 'organization admin']) {
    assert.equal(page(role).canPay, true, role);
    assert.match(page(role).message, /Continue to payment to restore access/);
  }
  for (const role of ['member', 'instructor', 'project_manager', 'User', '', undefined, null, 'not an admin']) {
    assert.equal(page(role).canPay, false, String(role));
    assert.match(page(role).message, /Only an administrator of your organization can pay/);
  }
});

test('a suspension is not lifted by paying, so nobody is offered it', () => {
  for (const role of ['admin', 'member']) {
    const { canPay, title, message } = lockedPage({ role, subscription: { status: 'suspended' } });
    assert.equal(canPay, false);
    assert.match(title, /suspended/);
    assert.match(message, /support/);
  }
});

test('the locked page and the server agree on who may pay', () => {
  assert.match(read('src/pages/api/subscriptions/checkout.js'), /scope: 'admin',\s+skipSubscriptionCheck: true/);
  assert.match(read('src/lib/middleware/withOrgScope.js'), /import \{[^}]*isAdmin[^}]*\} from '\.\.\/auth\/roleNormalization\.js'/);
  // Switching away works while the selected organization is locked: scope 'auth' skips that check
  for (const route of ['list-parent-organizations', 'switch-parent-organization']) {
    assert.match(read(`src/pages/api/organization/${route}.js`), /scope: 'auth'/);
  }
});
