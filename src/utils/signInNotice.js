/**
 * Notice shown on the home page when a sign-in ends there with ?error=<code>.
 *
 * The code comes from the address, so it is looked up only among the codes
 * listed here; anything else gives no notice.
 */

const SIGN_IN_NOTICES = Object.freeze({
  account_inactive: 'Your account has been deactivated. Please contact your administrator.',
  authentication_failed: 'We could not sign you in. Please try again.',
  email_not_confirmed: 'We could not sign you in, because your email address is not confirmed yet. If you are new here, please sign up. If you were invited, please use the link in your invitation.'
});

/**
 * @param {unknown} code - The `error` value from the address
 * @returns {string|null} The notice text, or null when there is none to show
 */
export function getSignInNotice(code) {
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(SIGN_IN_NOTICES, code)) {
    return null;
  }
  return SIGN_IN_NOTICES[code];
}

/** The codes that have a notice. */
export const SIGN_IN_NOTICE_CODES = Object.freeze(Object.keys(SIGN_IN_NOTICES));
