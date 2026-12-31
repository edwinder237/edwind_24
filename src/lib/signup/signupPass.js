/**
 * What the browser carries between the steps of a sign-up: one encrypted cookie that scripts can't
 * read. First it says to which address a code was sent, then, with `userId`, that the code was right.
 * The address itself is not in it, only a fingerprint to compare with.
 */
import { parse, serialize } from 'cookie';
import { decrypt, encrypt, hash } from '../crypto/index.js';
import { toAddress } from '../users/addresses.js';

/** How long the next step may take, in seconds (30 minutes) */
export const SIGNUP_PASS_SECONDS = 30 * 60;

// Told apart from the other cookies that are encrypted with the same key
const USE = 'signup';

const cookieName = () => (process.env.NODE_ENV === 'production' ? '__Host-edbahn_signup' : 'edbahn_signup');
const cookie = (value, maxAge) => serialize(cookieName(), value, {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge,
});

/**
 * @param {Object} pass
 * @param {string} pass.email
 * @param {string} [pass.userId] - The account at the sign-in service, once its address is proven
 * @param {string|null} [pass.sessionId] - The session that came with it
 */
export function signupPassCookie({ email, userId, sessionId }, now = Date.now()) {
  const pass = { use: USE, address: hash(toAddress(email)), userId, sessionId, until: now + SIGNUP_PASS_SECONDS * 1000 };
  return cookie(encrypt(pass), SIGNUP_PASS_SECONDS);
}

export const clearSignupPass = () => cookie('', 0);

/** The pass this browser holds, whatever its address and age: only to end the session in it */
export function heldSignupPass(req) {
  const value = parse(req.headers?.cookie || '')[cookieName()];
  if (!value) return null;
  try {
    const pass = decrypt(value);
    return pass?.use === USE ? pass : null;
  } catch {
    return null;
  }
}

/**
 * The pass of this browser for this address; null when there is none, it is for another address, or
 * it is too old.
 */
export function readSignupPass(req, email, now = Date.now()) {
  const pass = heldSignupPass(req);
  return pass?.address === hash(toAddress(email)) && pass.until > now ? pass : null;
}
