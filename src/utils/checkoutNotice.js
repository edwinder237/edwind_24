/**
 * What the billing tab and the payment page say when a person comes back from paying.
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

const STORAGE_KEY = 'checkout_unconfirmed';

/**
 * Remembers, for this browser tab, that a payment was made or attempted and is
 * not confirmed yet, so the payment page can ask before it leads to paying again.
 *
 * @param {string|null} kind - UNCHECKED or UNFINISHED; anything else forgets it
 * @param {() => Storage} [storage] - A function: reading sessionStorage can itself fail
 */
export function rememberCheckoutNotice(kind, storage = () => window.sessionStorage) {
  try {
    if (checkoutNoticeText(kind)) storage().setItem(STORAGE_KEY, kind);
    else storage().removeItem(STORAGE_KEY);
  } catch (error) {
    // Without storage the payment page works as before
  }
}

/** @returns {string|null} The remembered kind */
export function rememberedCheckoutNotice(storage = () => window.sessionStorage) {
  try {
    const kind = storage().getItem(STORAGE_KEY);
    return checkoutNoticeText(kind) ? kind : null;
  } catch (error) {
    return null;
  }
}

/** The billing tab, opened so that it shows the warning and the "Sync from Stripe" button. */
export function billingTabAddress(kind) {
  return `/organization-settings?tab=billing&checkout=${kind}`;
}
