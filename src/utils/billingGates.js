/**
 * Where the billing gates send a signed-in person, or null to let them stay.
 *
 * These only guide the browser. What an organization may do is decided by the
 * server. AuthGuard calls them; the tests call them directly.
 */

import { isAdmin } from '../lib/auth/roleNormalization.js';
import { UNCHECKED, UNFINISHED } from './checkoutNotice.js';

const ENDED_STATUSES = ['canceled', 'suspended'];

/**
 * Whether this is the owner console, for somebody who may open it. That has nothing to do with the
 * organization they are in, so its billing doesn't close it. Who may is decided in /api/user.
 */
const isOwnConsole = (subscription, { pathname }) =>
  subscription.consoleOpen === true && (pathname === '/internal' || pathname.startsWith('/internal/'));

/**
 * Whether this is the billing tab, opened after a payment that could not be
 * checked or set up yet: the tab says so, and neither gate would tell the
 * truth. Anywhere else the address changes nothing. A subscription suspended
 * by an administrator stays closed.
 */
function showsCheckoutNotice({ pathname, query }, status) {
  return (
    pathname === '/organization-settings' &&
    query?.tab === 'billing' &&
    (query.checkout === UNCHECKED || query.checkout === UNFINISHED) &&
    status !== 'suspended'
  );
}

/**
 * @param {Object|null|undefined} subscription - `user.subscription`
 * @param {{ pathname: string, query: Object }} route
 * @returns {string|null}
 */
export function endedSubscriptionRedirect(subscription, route) {
  // The platform owner is never locked out by billing state (decided server-side in /api/user)
  if (!subscription || subscription.ownerBypass || isOwnConsole(subscription, route)) return null;
  if (!ENDED_STATUSES.includes(subscription.status)) return null;
  return showsCheckoutNotice(route, subscription.status) ? null : '/subscription-inactive';
}

/**
 * @param {Object|null|undefined} subscription - `user.subscription`
 * @param {{ pathname: string, query: Object }} route
 * @param {{ checkoutCompleted?: boolean }} [session]
 * @returns {string|null}
 */
export function checkoutRedirect(subscription, route, { checkoutCompleted = false } = {}) {
  if (!subscription?.requiresCheckout || checkoutCompleted || isOwnConsole(subscription, route)) return null;
  // An ended subscription has its own page
  if (ENDED_STATUSES.includes(subscription.status)) return null;
  return showsCheckoutNotice(route, subscription.status) ? null : '/checkout-required';
}

/**
 * What the locked page says, and whether it offers the way to payment. The same
 * rule as the server's: only an administrator pays, and paying does not lift a
 * suspension.
 *
 * @param {Object} user
 * @returns {{ title: string, message: string, canPay: boolean }}
 */
export function lockedPage(user) {
  if (user.subscription?.status === 'suspended') {
    return {
      title: 'Your subscription has been suspended',
      message: 'Only our support team can lift a suspension. Please contact them to restore access.',
      canPay: false
    };
  }
  const canPay = isAdmin(user.role);
  return {
    title: 'Your subscription is no longer active',
    message: canPay
      ? 'Your organization no longer has an active subscription. Continue to payment to restore access.'
      : 'Your organization no longer has an active subscription. Only an administrator of your organization can pay for it: please ask one of them to sign in and continue to payment.',
    canPay
  };
}
