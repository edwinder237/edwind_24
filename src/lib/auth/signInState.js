/**
 * Sign-in state: ties the end of a sign-in to the browser that started it.
 *
 * When this app starts a sign-in it makes a random value, keeps it in a
 * cookie, and sends the same value along to the identity provider. The
 * provider hands it back on return. The sign-in is completed only when the
 * value in the address equals the one in the cookie.
 *
 * A return that does not match is not completed. It is answered with a fresh
 * sign-in started from here (once), so a sign-in the provider started by
 * itself, such as an accepted invitation, still ends signed in. A state made
 * for that second attempt carries a marker, in the address and in the cookie.
 * A return that does not match while either one carries the marker stops, so
 * there is never more than one extra hop.
 *
 * This module uses Node's crypto only and reads no request, so unit tests
 * import it directly.
 */

import crypto from 'crypto';

/** How long a started sign-in may take, in seconds (10 minutes). */
export const STATE_MAX_AGE_SECONDS = 10 * 60;

const BASE_COOKIE_NAME = 'edbahn_signin_state';
const RETRY_MARKER = '.r';
// Signing in again beside a page that is still open (pages/auth/again.js)
const AGAIN_MARKER = '.a';

// 32 random bytes as base64url, optionally followed by one of the markers.
const STATE_PATTERN = /^[A-Za-z0-9_-]{43}(\.[ra])?$/;

/**
 * Name of the state cookie. In production it carries the `__Host-` prefix, which
 * browsers only accept from this exact host over HTTPS.
 *
 * @param {Object} [env] - Environment variables
 * @returns {string}
 */
export function stateCookieName(env = process.env) {
  return env.NODE_ENV === 'production' ? `__Host-${BASE_COOKIE_NAME}` : BASE_COOKIE_NAME;
}

/**
 * Makes a new state value.
 *
 * @param {Object} [options]
 * @param {boolean} [options.retry] - True for the one extra attempt started after a return that did not match
 * @returns {string}
 */
export function createSignInState({ retry = false, again = false } = {}) {
  const value = crypto.randomBytes(32).toString('base64url');
  if (retry) return `${value}${RETRY_MARKER}`;
  return again ? `${value}${AGAIN_MARKER}` : value;
}

/** Whether a state was made for signing in again beside an open page */
export const isSignInAgain = (state) => isSignInState(state) && state.endsWith(AGAIN_MARKER);

/**
 * @param {unknown} value
 * @returns {boolean} True if the value has the shape of a state made here
 */
export function isSignInState(value) {
  return typeof value === 'string' && STATE_PATTERN.test(value);
}

// The only whitespace a Cookie header allows around a pair: space and tab.
function stripSpaceAndTab(text) {
  return text.replace(/^[ \t]+|[ \t]+$/g, '');
}

function hasRetryMarker(value) {
  return typeof value === 'string' && value.endsWith(RETRY_MARKER);
}

function cookieAttributes(maxAgeSeconds, env) {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  return `; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

/**
 * Set-Cookie value that remembers a started sign-in.
 * SameSite=Lax, so the browser sends it when the provider redirects back.
 *
 * @param {string} state - A value from createSignInState
 * @param {Object} [options] - { env } for tests
 * @returns {string}
 */
export function buildStateCookie(state, { env = process.env } = {}) {
  if (!isSignInState(state)) {
    throw new Error('Cannot remember a sign-in without a valid state');
  }
  return `${stateCookieName(env)}=${state}${cookieAttributes(STATE_MAX_AGE_SECONDS, env)}`;
}

/**
 * Set-Cookie value that forgets a started sign-in.
 *
 * @param {Object} [options] - { env } for tests
 * @returns {string}
 */
export function buildClearStateCookie({ env = process.env } = {}) {
  return `${stateCookieName(env)}=${cookieAttributes(0, env)}`;
}

/**
 * Reads the state cookie from a Cookie header.
 * Returns null unless exactly one well-formed value is present.
 *
 * The name must match exactly. Only the space and tab a Cookie header allows
 * around a pair are set aside: a name that merely looks like ours after wider
 * trimming is another cookie, and browsers do not hold it to the `__Host-` rules.
 *
 * @param {unknown} cookieHeader - The request's Cookie header
 * @param {Object} [options] - { env } for tests
 * @returns {string|null}
 */
export function readStateCookie(cookieHeader, { env = process.env } = {}) {
  const text = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (typeof text !== 'string' || text.length === 0) {
    return null;
  }

  const name = stateCookieName(env);
  const values = new Set();
  for (const part of text.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1 || stripSpaceAndTab(part.slice(0, separator)) !== name) {
      continue;
    }
    values.add(stripSpaceAndTab(part.slice(separator + 1)));
  }

  if (values.size !== 1) {
    return null;
  }
  const [value] = values;
  return isSignInState(value) ? value : null;
}

/**
 * Decides what to do with a return from the identity provider.
 *
 *   'match' - the state in the address equals the cookie: complete the sign-in
 *   'retry' - it does not, and this is a first arrival: start a fresh sign-in from here
 *   'stop'  - it does not, and the extra attempt was already made: give up
 *
 * The extra attempt was already made when the state in the address carries the
 * second-attempt mark, or when the cookie this browser holds does. The second
 * case ends the hops even if a return comes back without any state.
 *
 * @param {Object} input
 * @param {string|null} input.cookieState - From readStateCookie
 * @param {unknown} input.queryState - The `state` value in the address
 * @returns {'match'|'retry'|'stop'}
 */
export function checkSignInReturn({ cookieState, queryState } = {}) {
  if (isSignInState(cookieState) && isSignInState(queryState)) {
    const expected = Buffer.from(cookieState, 'utf8');
    const given = Buffer.from(queryState, 'utf8');
    if (expected.length === given.length && crypto.timingSafeEqual(expected, given)) {
      return 'match';
    }
  }

  // Whatever arrived, the second-attempt marker in the address or in the cookie means we already tried again.
  if (hasRetryMarker(queryState) || (isSignInState(cookieState) && hasRetryMarker(cookieState))) {
    return 'stop';
  }

  return 'retry';
}

/**
 * Says, in a few fixed words and without any value, why a return did not match.
 * For the log line written when a fresh sign-in is started or a sign-in is refused.
 *
 * @param {Object} input
 * @param {string|null} input.cookieState - From readStateCookie
 * @param {unknown} input.queryState - The `state` value in the address
 * @returns {'no state and no cookie'|'no cookie'|'no state'|'state not made here'|'different state'}
 */
export function describeSignInReturn({ cookieState, queryState } = {}) {
  const hasCookie = isSignInState(cookieState);
  const hasState = queryState !== undefined && queryState !== null && queryState !== '';

  if (!hasState && !hasCookie) {
    return 'no state and no cookie';
  }
  if (!hasState) {
    return 'no state';
  }
  if (!isSignInState(queryState)) {
    return 'state not made here';
  }
  if (!hasCookie) {
    return 'no cookie';
  }
  return 'different state';
}
