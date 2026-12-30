/**
 * Calendar connect state: ties the end of a calendar connection to the browser
 * that started it.
 *
 * When a calendar connection starts, this app makes a random value, keeps it in
 * a short-lived cookie, and puts the same value inside the encrypted state sent
 * to the calendar provider. On return, the connection is saved only if the
 * value in the state equals the one in the cookie.
 *
 * One cookie per provider, so connecting two calendars at once works. A
 * return that does not match is refused.
 *
 * This module reads no request and gets encryption passed in, so unit tests
 * import it directly.
 */

import crypto from 'crypto';
import { safeReturnPath } from '../auth/returnPath.js';

/** How long a started connection may take, in seconds (15 minutes, as the state's own limit). */
export const CONNECT_MAX_AGE_SECONDS = 15 * 60;

const BASE_COOKIE_NAME = 'edbahn_calendar_connect';
const PROVIDERS = ['google', 'microsoft'];

// 32 random bytes as base64url.
const NONCE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Name of a provider's connect cookie. In production it carries the `__Host-`
 * prefix, which browsers only accept from this exact host over HTTPS.
 *
 * @param {'google'|'microsoft'} provider
 * @param {Object} [env] - Environment variables
 * @returns {string}
 */
export function connectCookieName(provider, env = process.env) {
  if (!PROVIDERS.includes(provider)) {
    throw new Error('Unknown calendar provider');
  }
  const name = `${BASE_COOKIE_NAME}_${provider}`;
  return env.NODE_ENV === 'production' ? `__Host-${name}` : name;
}

/** @returns {string} A new random value for one connection */
export function createConnectNonce() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * @param {unknown} value
 * @returns {boolean} True if the value has the shape of a value made here
 */
export function isConnectNonce(value) {
  return typeof value === 'string' && NONCE_PATTERN.test(value);
}

function cookieAttributes(maxAgeSeconds, env) {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  return `; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

/**
 * Set-Cookie value that remembers a started connection.
 * SameSite=Lax, so the browser sends it when the provider redirects back.
 *
 * @param {'google'|'microsoft'} provider
 * @param {string} nonce - A value from createConnectNonce
 * @param {Object} [options] - { env } for tests
 * @returns {string}
 */
export function buildConnectCookie(provider, nonce, { env = process.env } = {}) {
  if (!isConnectNonce(nonce)) {
    throw new Error('Cannot remember a calendar connection without a valid value');
  }
  return `${connectCookieName(provider, env)}=${nonce}${cookieAttributes(CONNECT_MAX_AGE_SECONDS, env)}`;
}

/**
 * Set-Cookie value that forgets a started connection.
 *
 * @param {'google'|'microsoft'} provider
 * @param {Object} [options] - { env } for tests
 * @returns {string}
 */
export function buildClearConnectCookie(provider, { env = process.env } = {}) {
  return `${connectCookieName(provider, env)}=${cookieAttributes(0, env)}`;
}

// Only ASCII spaces around a cookie name or value, never other characters.
const stripSpaces = (text) => text.replace(/^ +| +$/g, '');

/**
 * Reads the connect cookie from a Cookie header.
 * Returns null unless exactly one well-formed value is present.
 *
 * @param {'google'|'microsoft'} provider
 * @param {unknown} cookieHeader - The request's Cookie header
 * @param {Object} [options] - { env } for tests
 * @returns {string|null}
 */
export function readConnectCookie(provider, cookieHeader, { env = process.env } = {}) {
  const text = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (typeof text !== 'string' || text.length === 0) {
    return null;
  }

  const name = connectCookieName(provider, env);
  const values = new Set();
  for (const part of text.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1 || stripSpaces(part.slice(0, separator)) !== name) {
      continue;
    }
    values.add(stripSpaces(part.slice(separator + 1)));
  }

  if (values.size !== 1) {
    return null;
  }
  const [value] = values;
  return isConnectNonce(value) ? value : null;
}

/**
 * True only if the value carried in the state equals the one in the cookie.
 *
 * @param {Object} input
 * @param {string|null} input.cookieNonce - From readConnectCookie
 * @param {unknown} input.stateNonce - The value inside the decrypted state
 * @returns {boolean}
 */
export function connectReturnMatches({ cookieNonce, stateNonce } = {}) {
  if (!isConnectNonce(cookieNonce) || !isConnectNonce(stateNonce)) {
    return false;
  }
  const expected = Buffer.from(cookieNonce, 'utf8');
  const given = Buffer.from(stateNonce, 'utf8');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** Where the integrations page is: the default and fallback return path. */
export const DEFAULT_RETURN_PATH = '/apps/profiles/user/integrations';

/** How long the encrypted state stays valid, in milliseconds. */
const STATE_MAX_AGE_MS = CONNECT_MAX_AGE_SECONDS * 1000;

/**
 * Starts a connection: the encrypted state for the provider and the cookie
 * to set on this browser.
 *
 * @param {Object} input
 * @param {'google'|'microsoft'} input.provider
 * @param {number|string} input.userId - The signed-in user's database id
 * @param {unknown} input.returnUrl - Requested return path (from the request; checked here)
 * @param {(text: string) => string} input.encrypt
 * @param {number} [input.now]
 * @param {Object} [input.env]
 * @returns {{ state: string, cookie: string }}
 */
export function startConnect({ provider, userId, returnUrl, encrypt, now = Date.now(), env = process.env }) {
  const nonce = createConnectNonce();
  const state = encrypt(JSON.stringify({
    provider,
    userId,
    timestamp: now,
    nonce,
    returnUrl: safeReturnPath(returnUrl, DEFAULT_RETURN_PATH),
  }));
  return { state, cookie: buildConnectCookie(provider, nonce, { env }) };
}

/**
 * Checks a return from the calendar provider.
 *
 * @param {Object} input
 * @param {'google'|'microsoft'} input.provider
 * @param {unknown} input.state - The `state` value in the address
 * @param {unknown} input.cookieHeader - The request's Cookie header
 * @param {(text: string) => string} input.decrypt
 * @param {number} [input.now]
 * @param {Object} [input.env]
 * @returns {{ ok: true, userId: number|string, returnPath: string } | { ok: false, error: 'invalid_state'|'expired_state' }}
 */
export function verifyConnectReturn({ provider, state, cookieHeader, decrypt, now = Date.now(), env = process.env }) {
  let stateData;
  try {
    stateData = JSON.parse(decrypt(state));
  } catch {
    return { ok: false, error: 'invalid_state' };
  }
  if (!stateData || typeof stateData !== 'object') {
    return { ok: false, error: 'invalid_state' };
  }

  // Made for this provider's callback?
  if (stateData.provider !== provider) {
    return { ok: false, error: 'invalid_state' };
  }

  // Started in this browser? (A connect link opened by someone else has no matching cookie.)
  const cookieNonce = readConnectCookie(provider, cookieHeader, { env });
  if (!connectReturnMatches({ cookieNonce, stateNonce: stateData.nonce })) {
    return { ok: false, error: 'invalid_state' };
  }

  if (typeof stateData.timestamp !== 'number' || now - stateData.timestamp > STATE_MAX_AGE_MS) {
    return { ok: false, error: 'expired_state' };
  }

  return {
    ok: true,
    userId: stateData.userId,
    returnPath: safeReturnPath(stateData.returnUrl, DEFAULT_RETURN_PATH),
  };
}

/**
 * Adds a query value to a return path that may already have a query.
 * @param {string} path - A path from verifyConnectReturn
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
export function withQuery(path, key, value) {
  const hashAt = path.indexOf('#');
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : path.slice(hashAt);
  return `${base}${base.includes('?') ? '&' : '?'}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash}`;
}

/**
 * Adds a Set-Cookie value to a response without dropping any already set
 * (the sign-in check may set its own on the same response).
 * @param {Object} res - The response
 * @param {string} cookie - A value from buildConnectCookie or buildClearConnectCookie
 */
export function appendCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  const current = existing === undefined || existing === null ? [] : Array.isArray(existing) ? existing : [String(existing)];
  res.setHeader('Set-Cookie', [...current, cookie]);
}
