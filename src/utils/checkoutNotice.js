/**
 * What the billing tab does and says when a person comes back from paying.
 *
 * No imports, so unit tests load this directly.
 */

/** Stripe could not be asked about the payment, or its answer could not be used. */
export const UNCHECKED = 'unchecked';

/** The payment is known, but the subscription is not set up here yet. */
export const UNFINISHED = 'unfinished';

const DO_NOT_PAY_AGAIN = 'If you have just paid, please do not pay again: wait a moment, then press "Sync from Stripe".';

/**
 * @param {string|null} kind - UNCHECKED, UNFINISHED or nothing
 * @returns {string|null} The warning to show, never a word of success
 */
export function checkoutNoticeText(kind) {
  if (kind === UNCHECKED) return `Your payment could not be checked yet. ${DO_NOT_PAY_AGAIN}`;
  if (kind === UNFINISHED) return `Your subscription could not be set up here yet. ${DO_NOT_PAY_AGAIN}`;
  return null;
}

/**
 * Whether the gates that send a person away to pay, or to the page for ended
 * subscriptions, stay open: the payment just made could not be checked, or not
 * set up yet, so neither page would tell the truth. A subscription suspended by an
 * administrator stays closed.
 *
 * @param {unknown} checkout - The `checkout` value in the page's address
 * @param {string} [status] - The stored subscription status
 * @returns {boolean}
 */
export function keepsBillingTabOpen(checkout, status) {
  return (checkout === UNCHECKED || checkout === UNFINISHED) && status !== 'suspended';
}
