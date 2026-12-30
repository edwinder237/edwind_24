/**
 * Readers for Stripe objects whose shape differs between API versions.
 *
 * Pure functions, no imports: they are shared by the webhook code and its tests.
 */

/** API version used when the webhook code fetches an object from Stripe. */
export const WEBHOOK_STRIPE_API_VERSION = '2026-01-28.clover';

/** Statuses for which a Stripe subscription can be attached to an organization. */
export const LIVE_SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due'];

/** Statuses that mean the Stripe subscription is over. */
export const ENDED_SUBSCRIPTION_STATUSES = ['canceled', 'incomplete_expired'];

/**
 * Stripe references are either an ID string or an expanded object.
 *
 * @param {string|Object|null|undefined} reference
 * @returns {string|null}
 */
export function stripeId(reference) {
  if (typeof reference === 'string' && reference) return reference;
  if (reference && typeof reference === 'object' && typeof reference.id === 'string') return reference.id;
  return null;
}

/**
 * @param {number|null|undefined} seconds - Unix time in seconds
 * @returns {Date|null}
 */
export function dateFromUnix(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000);
}

/**
 * Billing period of a subscription. Older API versions carry it on the
 * subscription, newer ones on the first subscription item.
 *
 * @param {Object} subscription - Stripe subscription
 * @returns {{ start: Date|null, end: Date|null }}
 */
export function subscriptionPeriod(subscription) {
  const item = subscription?.items?.data?.[0];
  return {
    start: dateFromUnix(subscription?.current_period_start ?? item?.current_period_start),
    end: dateFromUnix(subscription?.current_period_end ?? item?.current_period_end)
  };
}

/**
 * Price and product of a subscription's first item.
 *
 * @param {Object} subscription - Stripe subscription
 * @returns {{ priceId: string|null, productId: string|null }}
 */
export function subscriptionPrice(subscription) {
  const price = subscription?.items?.data?.[0]?.price;
  return {
    priceId: stripeId(price),
    productId: stripeId(price?.product)
  };
}

/**
 * Subscription an invoice belongs to. Older API versions carry it on the
 * invoice, newer ones under parent.subscription_details.
 *
 * @param {Object} invoice - Stripe invoice
 * @returns {string|null}
 */
export function invoiceSubscriptionId(invoice) {
  return (
    stripeId(invoice?.subscription) ||
    stripeId(invoice?.parent?.subscription_details?.subscription) ||
    null
  );
}
