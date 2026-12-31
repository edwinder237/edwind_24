/**
 * Readers for Stripe objects whose shape differs between API versions.
 *
 * Pure functions, no imports: they are shared by the webhook code and its tests.
 */

/** API version used when the webhook code fetches an object from Stripe. */
export const WEBHOOK_STRIPE_API_VERSION = '2026-01-28.clover';

/** Limits for reads from Stripe that someone waits for. */
export const STRIPE_READ_LIMITS = { timeout: 5000, maxNetworkRetries: 0 };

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
 * When a subscription is set to end, or null when no end is scheduled.
 *
 * Stripe gives the date in cancel_at. A subscription only marked to end with
 * its billing period, without that date, ends when the period does.
 *
 * @param {Object} subscription - Stripe subscription
 * @returns {Date|null}
 */
export function scheduledCancellation(subscription) {
  const date = dateFromUnix(subscription?.cancel_at);
  if (date) return date;
  return subscription?.cancel_at_period_end === true ? subscriptionPeriod(subscription).end : null;
}

/**
 * Whether an organization's row, as stored, is live and set to end. A row
 * keeps its date after the subscription ended; that is no longer a scheduled one.
 *
 * @param {Object} row - Row of the subscriptions table
 * @returns {boolean}
 */
export function rowIsScheduledToEnd(row) {
  return Boolean(row?.cancelAt && row.stripeSubscriptionId && row.status !== 'canceled');
}

/**
 * The billing period as columns to store. A date Stripe does not give is left
 * out, never made up, so what is stored stays.
 *
 * @param {Object} subscription - Stripe subscription
 * @returns {{ currentPeriodStart?: Date, currentPeriodEnd?: Date }}
 */
export function periodToStore(subscription) {
  const { start, end } = subscriptionPeriod(subscription);
  return {
    ...(start && { currentPeriodStart: start }),
    ...(end && { currentPeriodEnd: end })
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
