/**
 * Session token: a signed, expiring statement of who is signed in.
 *
 * Format: v1.<payload>.<signature>
 *   payload   = base64url(JSON { uid, sid, iat, exp, mark, org, role, perms }); org and role only when a role was
 *               granted, mark only when the person has one (signIns.js)
 *   signature = base64url(HMAC-SHA256(key, "v1." + payload))
 *
 * The token is issued once, at sign-in, after the identity provider has
 * confirmed the user server-to-server. A later request is trusted only if
 * its token verifies. Nothing in the token is secret: what matters is that
 * it cannot be changed, or made up, without the signing key.
 *
 * This module uses Node's crypto only and reads no request, so unit tests
 * import it directly.
 */

import crypto from 'crypto';

export const SESSION_TOKEN_VERSION = 'v1';

/** How long a sign-in lasts, in seconds (7 days). */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

// Keeps the cookie under the 4096-byte limit browsers apply, name and attributes included.
const MAX_TOKEN_LENGTH = 3800;
const MAX_CLOCK_SKEW_SECONDS = 300;
const MIN_SECRET_LENGTH = 32;
const MAX_PERMISSIONS = 200;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const PERMISSION_PATTERN = /^[A-Za-z0-9_:.*/-]{1,128}$/;
const nameOrNull = (value) => (typeof value === 'string' && PERMISSION_PATTERN.test(value) ? value : null);

// Binds the derived key to this one job, so the same secret used elsewhere yields a different key.
const KEY_SALT = 'edbahn-session';
const KEY_INFO = 'session-token-v1';

let cachedKey = null;
let cachedKeySecret = null;
let announcedKeySource = false;

/**
 * Picks the secret the signing key is derived from.
 * A dedicated value is preferred; the identity provider's key is the fallback
 * so that sign-in keeps working where the dedicated value is absent or too short.
 *
 * @param {Object} env - Environment variables
 * @returns {{secret: string, source: string}|null}
 */
export function resolveSessionSecret(env = process.env) {
  const dedicated = env.WORKOS_COOKIE_PASSWORD;
  if (typeof dedicated === 'string' && dedicated.length >= MIN_SECRET_LENGTH) {
    return { secret: dedicated, source: 'WORKOS_COOKIE_PASSWORD' };
  }

  const fallback = env.WORKOS_API_KEY;
  if (typeof fallback === 'string' && fallback.length >= MIN_SECRET_LENGTH) {
    return { secret: fallback, source: 'WORKOS_API_KEY' };
  }

  return null;
}

/**
 * Derives the signing key. Done once per process, then reused.
 */
function getSigningKey(env) {
  const resolved = resolveSessionSecret(env);
  if (!resolved) {
    return null;
  }

  if (cachedKey && cachedKeySecret === resolved.secret) {
    return cachedKey;
  }

  // Say once per process which variable the key comes from (the name only, never the value).
  if (!announcedKeySource && env === process.env) {
    announcedKeySource = true;
    if (resolved.source === 'WORKOS_COOKIE_PASSWORD') {
      console.info('[session] Signing key derived from WORKOS_COOKIE_PASSWORD.');
    } else {
      console.warn(`[session] WORKOS_COOKIE_PASSWORD is missing or shorter than ${MIN_SECRET_LENGTH} characters; signing key derived from ${resolved.source}.`);
    }
  }

  cachedKey = Buffer.from(crypto.hkdfSync('sha256', resolved.secret, KEY_SALT, KEY_INFO, 32));
  cachedKeySecret = resolved.secret;
  return cachedKey;
}

function sign(key, signingInput) {
  return crypto.createHmac('sha256', key).update(signingInput).digest('base64url');
}

function encode(key, payload) {
  const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${SESSION_TOKEN_VERSION}.${payloadPart}`;
  return `${signingInput}.${sign(key, signingInput)}`;
}

/**
 * Keeps only well-formed permission names, without repeats.
 *
 * @param {unknown} permissions
 * @returns {string[]}
 */
export function normalizePermissions(permissions) {
  if (!Array.isArray(permissions)) {
    return [];
  }

  const seen = new Set();
  for (const permission of permissions) {
    if (typeof permission === 'string' && PERMISSION_PATTERN.test(permission)) {
      seen.add(permission);
    }
    if (seen.size >= MAX_PERMISSIONS) {
      break;
    }
  }
  return [...seen];
}

/**
 * Issues a token for a user the identity provider has just confirmed.
 *
 * @param {Object} identity
 * @param {string} identity.userId - The user's id at the identity provider
 * @param {string|null} [identity.sessionId] - The provider's session id, used at sign-out
 * @param {string|null} [identity.mark] - The person's mark at this moment (signIns.js)
 * @param {string[]} [identity.permissions] - Permissions the provider granted at sign-in
 * @param {string|null} [identity.role] - The role that they came with, null for none
 * @param {string|null} [identity.organizationId] - The organization of that role, by its id at the provider
 * @param {Object} [options]
 * @param {number} [options.now] - Current time in milliseconds (tests)
 * @param {Object} [options.env] - Environment variables (tests)
 * @returns {string} The token
 * @throws {Error} If no signing key is configured or the user id is malformed
 */
export function createSessionToken({ userId, sessionId = null, mark = null, permissions = [], role, organizationId } = {}, { now = Date.now(), env = process.env } = {}) {
  const key = getSigningKey(env);
  if (!key) {
    throw new Error('Session signing key is not configured');
  }

  if (typeof now !== 'number' || !Number.isFinite(now)) {
    throw new Error('Cannot create a session without a valid time');
  }

  if (typeof userId !== 'string' || !ID_PATTERN.test(userId)) {
    throw new Error('Cannot create a session without a valid user id');
  }

  const issuedAt = Math.floor(now / 1000);
  const base = {
    uid: userId,
    sid: typeof sessionId === 'string' && ID_PATTERN.test(sessionId) ? sessionId : null,
    iat: issuedAt,
    exp: issuedAt + SESSION_MAX_AGE_SECONDS,
    ...(mark !== null && { mark }),
    ...(role !== undefined && { org: nameOrNull(organizationId), role: nameOrNull(role) })
  };

  const token = encode(key, { ...base, perms: normalizePermissions(permissions) });
  if (token.length <= MAX_TOKEN_LENGTH) {
    return token;
  }

  // The permission list does not fit in a cookie. Sign in without it rather than fail:
  // permissions held in the database still apply.
  console.warn('[session] Permission list too large for the session; left out.');
  return encode(key, { ...base, perms: [] });
}

/**
 * Checks a token. Returns who it names, or null for anything that is not a
 * token this app issued and that is still within its lifetime.
 *
 * @param {unknown} token
 * @param {Object} [options]
 * @param {number} [options.now] - Current time in milliseconds (tests)
 * @param {Object} [options.env] - Environment variables (tests)
 * @returns {{userId: string, sessionId: string|null, mark: string|null, permissions: string[], role?: string|null, organizationId?: string|null, issuedAt: number, expiresAt: number}|null}
 *   Without `role`: a token from before it was part of it, or one that nothing was granted in
 */
export function verifySessionToken(token, { now = Date.now(), env = process.env } = {}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }

  // Without a real clock reading the expiry cannot be checked, so nothing verifies.
  if (typeof now !== 'number' || !Number.isFinite(now)) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [version, payloadPart, signaturePart] = parts;
  if (version !== SESSION_TOKEN_VERSION || !payloadPart || !signaturePart) {
    return null;
  }

  const key = getSigningKey(env);
  if (!key) {
    return null;
  }

  // Compare the signatures in constant time, so a wrong one gives no hint of how close it was.
  const expected = Buffer.from(sign(key, `${version}.${payloadPart}`), 'utf8');
  const given = Buffer.from(signaturePart, 'utf8');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch (error) {
    return null;
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const { uid, sid, mark = null, perms, org, role, iat, exp } = payload;

  if (typeof uid !== 'string' || !ID_PATTERN.test(uid)) {
    return null;
  }
  if (sid !== null && (typeof sid !== 'string' || !ID_PATTERN.test(sid))) {
    return null;
  }
  if (mark !== null && (typeof mark !== 'string' || !ID_PATTERN.test(mark))) {
    return null;
  }
  if (!Array.isArray(perms) || perms.some((permission) => typeof permission !== 'string' || !PERMISSION_PATTERN.test(permission))) {
    return null;
  }
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp)) {
    return null;
  }

  const nowSeconds = Math.floor(now / 1000);
  if (exp <= nowSeconds) {
    return null;
  }
  if (iat > nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
    return null;
  }
  if (exp <= iat || exp - iat > SESSION_MAX_AGE_SECONDS) {
    return null;
  }

  return {
    userId: uid,
    sessionId: sid,
    mark,
    permissions: perms,
    ...(role !== undefined && { role: nameOrNull(role), organizationId: nameOrNull(org) }),
    issuedAt: iat,
    expiresAt: exp
  };
}
