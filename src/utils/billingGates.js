/**
 * Where the billing gates send a signed-in person, or null to let them stay.
 *
 * These only guide the browser. What an organization may do is decided by the
 * server. AuthGuard calls them; the tests call them directly.
 */

import { UNCHECKED, UNFINISHED } from './checkoutNotice.js';

const ENDED_STATUSES = ['canceled', 'suspended'];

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
  if (!subscription || subscription.ownerBypass) return null;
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
  if (!subscription?.requiresCheckout || checkoutCompleted) return null;
  // An ended subscription has its own page
  if (ENDED_STATUSES.includes(subscription.status)) return null;
  return showsCheckoutNotice(route, subscription.status) ? null : '/checkout-required';
}
