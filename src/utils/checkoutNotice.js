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

const DAY_MS = 24 * 60 * 60 * 1000;
const storageKey = organizationId => `checkout_unconfirmed:${organizationId}`;

/**
 * Remembers, for this browser tab and this organization, that a payment was
 * made or attempted and is not confirmed yet, so the payment page can ask
 * before it leads to paying again. The note ends by itself after a day.
 *
 * @param {string|null} kind - UNCHECKED or UNFINISHED; anything else forgets it
 * @param {string} organizationId
 * @param {{ storage?: () => Storage, now?: number }} [options] - storage is a function: reading sessionStorage can itself fail
 */
export function rememberCheckoutNotice(kind, organizationId, { storage = () => window.sessionStorage, now = Date.now() } = {}) {
  if (!organizationId) return;
  try {
    if (checkoutNoticeText(kind)) storage().setItem(storageKey(organizationId), JSON.stringify({ kind, at: now }));
    else storage().removeItem(storageKey(organizationId));
  } catch (error) {
    // Without storage the payment page works as before
  }
}

/** @returns {string|null} The kind remembered for this organization in the last day */
export function rememberedCheckoutNotice(organizationId, { storage = () => window.sessionStorage, now = Date.now() } = {}) {
  if (!organizationId) return null;
  try {
    const { kind, at } = JSON.parse(storage().getItem(storageKey(organizationId))) ?? {};
    const age = now - at;
    return checkoutNoticeText(kind) && age >= 0 && age < DAY_MS ? kind : null;
  } catch (error) {
    return null;
  }
}

/** The billing tab, opened so that it shows the warning and the "Sync from Stripe" button. */
export function billingTabAddress(kind) {
  return `/organization-settings?tab=billing&checkout=${kind}`;
}
