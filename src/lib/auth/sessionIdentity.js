/**
 * Session identity: decides, once per request, who is signed in.
 *
 * The only thing that identifies a caller is the signed session cookie
 * (see sessionToken.js). `attachVerifiedIdentity` runs before any route code:
 *
 *   1. It reads the session cookie and verifies it. The cookie counts only
 *      under its exact name, and only when the request carries one value for
 *      it: two different session cookies identify no one.
 *   2. It sets `req.auth` to the verified identity, or to null.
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

import { createSessionToken, verifySessionToken, SESSION_MAX_AGE_SECONDS } from './sessionToken.js';

/** The session cookie's name outside production. In production it carries the `__Host-` prefix: see sessionCookieName. */
export const SESSION_COOKIE_NAME = 'edbahn_session';

const HOST_BOUND_SESSION_COOKIE_NAME = `__Host-${SESSION_COOKIE_NAME}`;

/**
 * Name of the session cookie. In production it carries the `__Host-` prefix, which
 * browsers accept only from this exact host, over HTTPS.
 *
 * @param {Object} [env] - Environment variables
 * @returns {string}
 */
export function sessionCookieName(env = process.env) {
  return env.NODE_ENV === 'production' ? HOST_BOUND_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}

// Every name a session cookie has had, or has in another environment. Under any of them
// except the current one, a cookie is never read and is not passed on to route code.
const SESSION_NAMES = new Set([SESSION_COOKIE_NAME, HOST_BOUND_SESSION_COOKIE_NAME]);

/** Older identity cookie names. Route code still reads them; their values are always set here, from the verified session. */
export const LEGACY_IDENTITY_COOKIES = Object.freeze(['workos_user_id', 'workos_access_token', 'workos_session_id']);

const LEGACY_USER_ID_COOKIE = 'workos_user_id';
const LEGACY_SESSION_ID_COOKIE = 'workos_session_id';
const LEGACY_NAMES = new Set(LEGACY_IDENTITY_COOKIES);

// Marks a request that has already been through attachVerifiedIdentity. A Symbol cannot be set from outside the process.
const IDENTITY_ATTACHED = Symbol('identityAttached');

// The only whitespace a Cookie header allows around a pair: space and tab.
function stripSpaceAndTab(text) {
  return text.replace(/^[ \t]+|[ \t]+$/g, '');
}

/**
 * Splits a Cookie header into its name/value pairs, values left exactly as sent.
 *
 * Each pair carries two readings of its name:
 *   name      - trimmed widely, the way general-purpose cookie parsers do. Used to DROP
 *               cookies: anything such a parser could read as one of our names goes.
 *   exactName - with only the space and tab a Cookie header allows set aside. Used to
 *               ACCEPT the session cookie: any other name is another cookie.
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
    pairs.push({
      name,
      value: part.slice(separator + 1).trim(),
      exactName: stripSpaceAndTab(part.slice(0, separator)),
      exactValue: stripSpaceAndTab(part.slice(separator + 1))
    });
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
 * @param {Object} identity - { userId, sessionId, permissions } as confirmed by the identity provider
 * @param {Object} [options] - { now, env } for tests
 * @returns {string}
 */
export function buildSessionCookie(identity, options = {}) {
  const env = options.env || process.env;
  const token = createSessionToken(identity, options);
  return `${sessionCookieName(env)}=${token}${cookieAttributes(SESSION_MAX_AGE_SECONDS, env)}`;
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

/**
 * Set-Cookie values that remove a session cookie left under a name no longer in use here.
 * Only names a browser will let this response remove: the `__Host-` name needs HTTPS.
 *
 * @param {Object} [options] - { env } for tests
 * @returns {string[]}
 */
export function buildClearStaleSessionCookies(options = {}) {
  const env = options.env || process.env;
  const current = sessionCookieName(env);
  return [...SESSION_NAMES]
    .filter((name) => name !== current && (name !== HOST_BOUND_SESSION_COOKIE_NAME || env.NODE_ENV === 'production'))
    .map((name) => `${name}=${cookieAttributes(0, env)}`);
}

/**
 * Set-Cookie values that sign a user out: the session cookie, any left under an
 * earlier name, and the older identity cookies.
 *
 * @param {Object} [options] - { env } for tests
 * @returns {string[]}
 */
export function buildClearSessionCookies(options = {}) {
  const env = options.env || process.env;
  return [
    `${sessionCookieName(env)}=${cookieAttributes(0, env)}`,
    ...buildClearStaleSessionCookies(options),
    ...buildClearLegacyCookies(options)
  ];
}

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
 * @returns {{userId: string, sessionId: string|null, permissions: string[], issuedAt: number, expiresAt: number}|null}
 */
export function attachVerifiedIdentity(req, res, options = {}) {
  if (req[IDENTITY_ATTACHED]) {
    return req.auth;
  }

  const pairs = readCookiePairs(req.headers ? req.headers.cookie : undefined);
  const sessionName = sessionCookieName(options.env || process.env);

  const tokens = new Set(); // the different values sent under the session cookie's exact name
  let sawLegacyCookie = false;
  let sawStaleSessionCookie = false;
  const kept = [];

  for (const pair of pairs) {
    if (LEGACY_NAMES.has(pair.name)) {
      // Dropped here; set again below from the verified session.
      sawLegacyCookie = true;
      continue;
    }

    if (pair.exactName === sessionName) {
      tokens.add(unquote(pair.exactValue));
      kept.push({ name: pair.exactName, value: pair.exactValue });
      continue;
    }

    if (SESSION_NAMES.has(pair.name)) {
      // A session cookie under another name: the one used before, or one that only
      // looks like ours. Never read, and not passed on.
      sawStaleSessionCookie = sawStaleSessionCookie || pair.name !== sessionName;
      continue;
    }

    kept.push({ name: pair.name, value: pair.value });
  }

  // One session cookie identifies its user. Two different ones identify no one:
  // this server only ever sets one, so it does not choose between them.
  let identity = null;
  if (tokens.size === 1) {
    try {
      identity = verifySessionToken([...tokens][0], options);
    } catch (error) {
      identity = null;
    }
  }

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

  req.auth = identity
    ? {
        userId: identity.userId,
        sessionId: identity.sessionId,
        permissions: identity.permissions,
        issuedAt: identity.issuedAt,
        expiresAt: identity.expiresAt
      }
    : null;

  Object.defineProperty(req, IDENTITY_ATTACHED, { value: true, enumerable: false });

  if (sawLegacyCookie) {
    appendSetCookie(res, buildClearLegacyCookies(options));
  }
  if (sawStaleSessionCookie) {
    appendSetCookie(res, buildClearStaleSessionCookies(options));
  }

  return req.auth;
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
 * Permissions the identity provider granted when the caller signed in.
 * Empty when the caller is not signed in.
 *
 * @param {Object} req - Request that has been through attachVerifiedIdentity
 * @returns {string[]}
 */
export function getSessionPermissions(req) {
  const permissions = req && req.auth ? req.auth.permissions : null;
  return Array.isArray(permissions) ? [...permissions] : [];
}
