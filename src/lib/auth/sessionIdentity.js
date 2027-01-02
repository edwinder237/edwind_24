/**
 * Session identity: decides, once per request, who is signed in.
 *
 * The only thing that identifies a caller is the signed session cookie
 * (see sessionToken.js). `attachVerifiedIdentity` runs before any route code:
 *
 *   1. It reads the session cookie and verifies it.
 *   2. It sets `req.auth` to the verified identity, or to null. A sign-in whose time is over identifies nobody;
 *      `req.overSession` then says which session it was, so that it can end at the sign-in service.
 *   3. It removes the older identity cookies from the request, whatever the
 *      browser sent, then sets them again from the verified session. Route
 *      code that still reads those names therefore only ever sees values this
 *      server issued, never values a browser supplied.
 *
 * Both `req.headers.cookie` and `req.cookies` are rewritten, because route
 * code reads cookies through either.
 *
 * This module reads no database and calls no outside service, so unit tests
 * import it directly.
 */

import { hasSessionSecret } from './sessionKeys.js';
import { createSessionToken, createUseToken, verifyOverSessionToken, verifySessionToken, verifyUseToken, KEPT_AFTER_SECONDS, SESSION_MAX_AGE_SECONDS } from './sessionToken.js';

export const SESSION_COOKIE_NAME = 'edbahn_session';
/** When the sign-in was last used. A cookie of its own: an answer that comes late, after signing out, can't bring the sign-in back */
export const USE_COOKIE_NAME = 'edbahn_last_use';

const HOST_ONLY = '__Host-';
const SIGN_IN_NAMES = [SESSION_COOKIE_NAME, USE_COOKIE_NAME];
const ALL_SIGN_IN_NAMES = new Set(SIGN_IN_NAMES.flatMap((name) => [name, HOST_ONLY + name]));

/**
 * The name of one of these two now. In production it starts with "__Host-": browsers take such a cookie only from
 * this very address and over HTTPS. It changes together with the keys (sessionKeys.js), which asks everybody to sign
 * in again anyway.
 */
export const nameNow = (name, env = process.env) => (env.NODE_ENV === 'production' && hasSessionSecret(env) ? HOST_ONLY + name : name);

/** The organization somebody has chosen (session/organizationSession.js) */
export const ORGANIZATION_COOKIE_NAME = 'edwind_current_org';

/** Older identity cookie names. Route code still reads them; their values are always set here, from the verified session. */
export const LEGACY_IDENTITY_COOKIES = Object.freeze(['workos_user_id', 'workos_access_token', 'workos_session_id']);

const LEGACY_USER_ID_COOKIE = 'workos_user_id';
const LEGACY_SESSION_ID_COOKIE = 'workos_session_id';
const LEGACY_NAMES = new Set(LEGACY_IDENTITY_COOKIES);

// Marks a request that has already been through attachVerifiedIdentity. A Symbol cannot be set from outside the process.
const IDENTITY_ATTACHED = Symbol('identityAttached');

/**
 * Splits a Cookie header into its name/value pairs, values left exactly as sent. `sentName`: without the spaces and
 * tabs that the header allows around it, and nothing else taken off. `name` is how other readers could take it.
 */
function readCookiePairs(header) {
  const text = Array.isArray(header) ? header.join('; ') : header;
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }

  const pairs = [];
  for (const part of text.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    if (!name) {
      continue;
    }
    pairs.push({ name, sentName: part.slice(0, separator).replace(/^[ \t]+|[ \t]+$/g, ''), value: part.slice(separator + 1).trim() });
  }
  return pairs;
}

function unquote(value) {
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
}

function decode(value) {
  if (!value.includes('%')) {
    return value;
  }
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

/**
 * Builds the object route code reads as `req.cookies`: first value wins, as in the framework's own parser.
 */
function toCookieObject(pairs) {
  const cookies = {};
  for (const { name, value } of pairs) {
    if (name === '__proto__') {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(cookies, name)) {
      cookies[name] = decode(unquote(value));
    }
  }
  return cookies;
}

function cookieAttributes(maxAgeSeconds, env) {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  return `; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Strict${secure}`;
}

/**
 * Set-Cookie value that signs a user in.
 *
 * @param {Object} identity - { userId, sessionId, permissions, role, organizationId } as confirmed by the identity provider, and the person's `mark` (signIns.js)
 * @param {Object} [options] - { now, env } for tests
 * @returns {string}
 */
export function buildSessionCookie(identity, options = {}) {
  const env = options.env || process.env;
  const token = createSessionToken(identity, options);
  return `${nameNow(SESSION_COOKIE_NAME, env)}=${token}${cookieAttributes(SESSION_MAX_AGE_SECONDS + KEPT_AFTER_SECONDS, env)}`;
}

/**
 * Set-Cookie value that says that the caller's sign-in is in use now.
 *
 * @param {Object} session - `req.auth`
 * @param {Object} [options] - { now, env } for tests
 * @returns {string}
 */
export function buildUseCookie(session, options = {}) {
  const { now = Date.now(), env = process.env } = options;
  return `${nameNow(USE_COOKIE_NAME, env)}=${createUseToken(session, options)}${cookieAttributes(session.expiresAt - Math.floor(now / 1000), env)}`;
}

/**
 * Set-Cookie values that remove the older identity cookies from the browser.
 *
 * @param {Object} [options] - { env } for tests
 * @returns {string[]}
 */
export function buildClearLegacyCookies(options = {}) {
  const env = options.env || process.env;
  return LEGACY_IDENTITY_COOKIES.map((name) => `${name}=${cookieAttributes(0, env)}`);
}

/** Set-Cookie values that remove the two cookies of a sign-in under the names that they don't have now */
function buildClearOtherNames(env) {
  if (env.NODE_ENV !== 'production') return []; // there was never another one
  const now = SIGN_IN_NAMES.map((name) => nameNow(name, env));
  return [...ALL_SIGN_IN_NAMES].filter((name) => !now.includes(name)).map((name) => `${name}=${cookieAttributes(0, env)}`);
}

/**
 * Set-Cookie values that sign a user out: the session cookie, the one about its use and the older identity cookies.
 *
 * @param {Object} [options] - { env } for tests
 * @returns {string[]}
 */
export function buildClearSessionCookies(options = {}) {
  const env = options.env || process.env;
  return [...SIGN_IN_NAMES.map((name) => `${nameNow(name, env)}=${cookieAttributes(0, env)}`), ...buildClearOtherNames(env), ...buildClearLegacyCookies(options)];
}

/** Set-Cookie value that forgets the chosen organization */
export const buildClearOrganizationCookie = (options = {}) => `${ORGANIZATION_COOKIE_NAME}=${cookieAttributes(0, options.env || process.env)}`;

/**
 * Set-Cookie values for somebody who signs out themselves: the organization they had chosen goes as well. A sign-in
 * that ends in another way, such as by its time, keeps it on purpose: signing in again beside an open page goes on in
 * the organization that the page shows. It opens nothing by itself, it counts only for somebody who is in there.
 */
export const buildSignOutCookies = (options = {}) => [...buildClearSessionCookies(options), buildClearOrganizationCookie(options)];

/**
 * Adds Set-Cookie values to a response without dropping the ones already on it.
 *
 * @param {Object} res - Response
 * @param {string[]} cookies - Set-Cookie values
 */
export function appendSetCookie(res, cookies) {
  if (!res || typeof res.setHeader !== 'function') {
    return;
  }
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  const current = existing === undefined || existing === null ? [] : Array.isArray(existing) ? existing : [String(existing)];
  res.setHeader('Set-Cookie', [...current, ...cookies]);
}

/**
 * Verifies the caller's session and rewrites the request's cookies so that
 * only verified identity values remain. Safe to call more than once.
 *
 * @param {Object} req - Request (API route or getServerSideProps `context.req`)
 * @param {Object} [res] - Response; when given, stale older cookies are removed from the browser
 * @param {Object} [options] - { now, env } for tests
 * @returns {{userId: string, sessionId: string|null, mark: string|null, permissions: string[], role?: string|null, organizationId?: string|null, issuedAt: number, expiresAt: number, lastUsedAt: number|null}|null}
 */
export function attachVerifiedIdentity(req, res, options = {}) {
  if (req[IDENTITY_ATTACHED]) {
    return req.auth;
  }

  const env = options.env || process.env;
  const [sessionName, useName] = SIGN_IN_NAMES.map((name) => nameNow(name, env));
  const pairs = readCookiePairs(req.headers ? req.headers.cookie : undefined);

  let identity = null;
  let overSession = null;
  let sawLegacyCookie = false;
  let sawOtherName = false;
  const kept = [];

  for (const pair of pairs) {
    if (LEGACY_NAMES.has(pair.name)) {
      // Dropped here; set again below from the verified session.
      sawLegacyCookie = true;
      continue;
    }

    if (ALL_SIGN_IN_NAMES.has(pair.name) && ![sessionName, useName].includes(pair.sentName)) {
      // One from before, or one that only looks like ours: it isn't read and doesn't go on to the route
      sawOtherName ||= ![sessionName, useName].includes(pair.name);
      continue;
    }

    if (pair.name === sessionName && !identity) {
      try {
        identity = verifySessionToken(unquote(pair.value), options);
        overSession = identity ? null : verifyOverSessionToken(unquote(pair.value), options);
      } catch (error) {
        identity = null;
      }
    }

    kept.push(pair);
  }

  // Without that cookie: used when it was issued. Null for a sign-in from before there was one
  const use = identity && kept.find(({ name }) => name === useName);
  const lastUsedAt = identity && ((use && verifyUseToken(unquote(use.value), identity, options)) ?? (identity.followsUse ? identity.issuedAt : null));

  if (identity) {
    kept.push({ name: LEGACY_USER_ID_COOKIE, value: identity.userId });
    if (identity.sessionId) {
      kept.push({ name: LEGACY_SESSION_ID_COOKIE, value: identity.sessionId });
    }
  }

  if (!req.headers) {
    req.headers = {};
  }
  if (kept.length > 0) {
    req.headers.cookie = kept.map(({ name, value }) => `${name}=${value}`).join('; ');
  } else {
    delete req.headers.cookie;
  }
  req.cookies = toCookieObject(kept);

  req.overSession = overSession;
  req.auth = identity
    ? {
        userId: identity.userId,
        sessionId: identity.sessionId,
        mark: identity.mark,
        permissions: identity.permissions,
        role: identity.role,
        organizationId: identity.organizationId,
        issuedAt: identity.issuedAt,
        expiresAt: identity.expiresAt,
        lastUsedAt
      }
    : null;

  Object.defineProperty(req, IDENTITY_ATTACHED, { value: true, enumerable: false });

  if (sawLegacyCookie) {
    appendSetCookie(res, buildClearLegacyCookies(options));
  }
  if (sawOtherName) {
    appendSetCookie(res, buildClearOtherNames(env));
  }

  return req.auth;
}

/**
 * Lets a request go on as a visitor's, when its sign-in no longer counts. The id of the session stays, so that
 * signing out still ends it at the sign-in service, unless it ended there already.
 *
 * @param {Object} req - A request that has been through attachVerifiedIdentity
 * @param {boolean} [hasEndedAtService]
 */
export function forgetIdentity(req, hasEndedAtService = false) {
  const isTheirs = ({ name }) => name === nameNow(SESSION_COOKIE_NAME) || name === LEGACY_USER_ID_COOKIE || (hasEndedAtService && name === LEGACY_SESSION_ID_COOKIE);
  const kept = readCookiePairs(req.headers.cookie).filter((pair) => !isTheirs(pair));
  req.headers.cookie = kept.map(({ name, value }) => `${name}=${value}`).join('; ');
  req.cookies = toCookieObject(kept);
  req.auth = null;
}

/**
 * Wraps a handler so the caller's identity is verified before it runs.
 *
 * @param {Function} handler - (req, res) handler
 * @param {Object} [options] - { now, env } for tests
 * @returns {Function}
 */
export function withVerifiedIdentity(handler, options = {}) {
  return function verifiedIdentityHandler(req, res) {
    attachVerifiedIdentity(req, res, options);
    return handler(req, res);
  };
}

/**
 * The signed-in user's id, or null. Reads the verified session only, so a
 * request that has not been through attachVerifiedIdentity identifies no one.
 *
 * @param {Object} req - Request
 * @returns {string|null}
 */
export function getVerifiedUserId(req) {
  const userId = req && req.auth ? req.auth.userId : null;
  return typeof userId === 'string' && userId.length > 0 ? userId : null;
}

/**
 * Permissions the identity provider granted when the caller signed in. They belong to the role that
 * the caller had then, so they count in that organization only, and until that role is another one.
 * Empty when the caller is not signed in.
 *
 * @param {Object} req - Request that has been through attachVerifiedIdentity
 * @param {{organizationId: string|null, role: string|null}} now - The organization the caller works in, by its
 *   id at the provider, and their role there now
 * @returns {string[]}
 */
export function getSessionPermissions(req, now) {
  const { permissions, organizationId, role } = (req && req.auth) || {};
  if (!Array.isArray(permissions)) {
    return [];
  }
  // A session from before the role was part of it: none is left 7 days after that
  const isOfThatRole = role === undefined || (role !== null && role === now.role && organizationId === now.organizationId);
  return isOfThatRole ? [...permissions] : [];
}
