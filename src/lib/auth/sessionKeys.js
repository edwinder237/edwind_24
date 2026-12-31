/**
 * Session keys: one key per job, all made from one dedicated secret.
 *
 * The secret is the host setting SESSION_SECRET. Each job gets its own key,
 * derived from it under its own label:
 *
 *   sessionToken       - signs the session token (see sessionToken.js)
 *   organisationCookie - encrypts the organisation cookie (see lib/crypto)
 *
 * The keys are made the first time they are needed and then reused; nothing is
 * derived per request. (The server loads this module once for pages and once
 * for API routes, so a running server makes them twice in all.)
 *
 * In production no other setting takes its place: without SESSION_SECRET nobody
 * can sign in, and the log says so by name. Outside production the setting
 * WORKOS_COOKIE_PASSWORD is accepted too, and the log says that it was used.
 *
 * This module uses Node's crypto only and reads no request, so unit tests
 * import it directly.
 */

import crypto from 'crypto';

/** Name of the host setting that holds the secret. */
export const SESSION_SECRET_ENV = 'SESSION_SECRET';

/** Accepted outside production only. */
export const LOCAL_FALLBACK_ENV = 'WORKOS_COOKIE_PASSWORD';

export const MIN_SECRET_LENGTH = 32;

const KEY_SALT = 'edbahn-session';

// One label per job. The label is what makes each key its own.
const KEY_LABELS = Object.freeze({
  sessionToken: 'session-token-v1',
  organisationCookie: 'organisation-cookie-v1'
});

const longEnough = (value) => typeof value === 'string' && value.length >= MIN_SECRET_LENGTH;

/**
 * Picks the secret the keys are derived from.
 *
 * @param {Object} [env] - Environment variables
 * @returns {{secret: string, source: string}|null} Null when no usable secret is set
 */
export function resolveSessionSecret(env = process.env) {
  if (longEnough(env[SESSION_SECRET_ENV])) {
    return { secret: env[SESSION_SECRET_ENV], source: SESSION_SECRET_ENV };
  }

  if (env.NODE_ENV !== 'production' && longEnough(env[LOCAL_FALLBACK_ENV])) {
    return { secret: env[LOCAL_FALLBACK_ENV], source: LOCAL_FALLBACK_ENV };
  }

  return null;
}

let cached = null; // { secret, keys }
let derivations = 0;
let announced = false;

function announce(resolved, env) {
  if (announced || env !== process.env) {
    return;
  }
  announced = true;

  // Says once where the keys come from: the setting's name, never its value.
  if (!resolved) {
    console.error(`[session] ${SESSION_SECRET_ENV} is missing or shorter than ${MIN_SECRET_LENGTH} characters; nobody can sign in.`);
  } else if (resolved.source === SESSION_SECRET_ENV) {
    console.info(`[session] Keys derived from ${SESSION_SECRET_ENV}.`);
  } else {
    console.warn(`[session] ${SESSION_SECRET_ENV} is not set; keys derived from ${resolved.source} (accepted outside production only).`);
  }
}

/**
 * The keys, one per job. Derived the first time they are asked for, then reused.
 *
 * @param {Object} [env] - Environment variables
 * @returns {{sessionToken: Buffer, organisationCookie: Buffer}|null} Null when no usable secret is set
 */
export function getSessionKeys(env = process.env) {
  const resolved = resolveSessionSecret(env);
  announce(resolved, env);

  if (!resolved) {
    return null;
  }

  if (cached && cached.secret === resolved.secret) {
    return cached.keys;
  }

  const keys = {};
  for (const [job, label] of Object.entries(KEY_LABELS)) {
    keys[job] = Buffer.from(crypto.hkdfSync('sha256', resolved.secret, KEY_SALT, label, 32));
  }

  derivations += 1;
  cached = { secret: resolved.secret, keys: Object.freeze(keys) };
  return cached.keys;
}

/**
 * How many times the keys have been derived in this process. For tests:
 * it does not grow with the number of requests.
 *
 * @returns {number}
 */
export function countKeyDerivations() {
  return derivations;
}
