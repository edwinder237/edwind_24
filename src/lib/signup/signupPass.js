/**
 * What the browser carries between the steps of a sign-up: one encrypted cookie that scripts can't
 * read. First it says to which address a code was sent, with a fingerprint of the code; then, with
 * `userId` in place of that, that the code was right. Neither the address nor the code is in it.
 */
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { parse, serialize } from 'cookie';
import { decrypt, encrypt, hash } from '../crypto/index.js';
import { toAddress } from '../users/addresses.js';
import { keyedFingerprint } from './keyedFingerprint.js';

/** How long a code works, in seconds (10 minutes) */
export const CODE_SECONDS = 10 * 60;
/** How long the next step may take once the code was right, in seconds (30 minutes) */
export const SIGNUP_PASS_SECONDS = 30 * 60;

// Told apart from the other cookies that are encrypted with the same key
const USE = 'signup';

const cookieName = () => (process.env.NODE_ENV === 'production' ? '__Host-edbahn_signup' : 'edbahn_signup');
const cookie = (value, maxAge) => serialize(cookieName(), value, {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge,
});

/** Six digits that nobody can predict */
export const makeCode = () => String(randomInt(1_000_000)).padStart(6, '0');

/** The fingerprint of a code, good only for this address and until this moment */
const sealOf = (code, { address, until }) => keyedFingerprint('code', `${address}|${until}|${code}`);

/** For the browser that asked for a code. `emailId` says with which email it was sent (signupLimits.js) */
export function codeSentCookie({ email, code, emailId }, now = Date.now()) {
  const pass = { use: USE, address: hash(toAddress(email)), until: now + CODE_SECONDS * 1000, emailId };
  return cookie(encrypt({ ...pass, seal: sealOf(code, pass) }), CODE_SECONDS);
}

/**
 * For the browser that gave the right one. `userId` is the account at the sign-in service; `id` is only
 * of this sign-up, so that what it made can be told from anything else (signupRecord.js).
 */
export function signupPassCookie({ email, userId }, now = Date.now()) {
  const pass = { use: USE, address: hash(toAddress(email)), until: now + SIGNUP_PASS_SECONDS * 1000, userId, id: randomUUID() };
  return cookie(encrypt(pass), SIGNUP_PASS_SECONDS);
}

export const clearSignupPass = () => cookie('', 0);

/**
 * The pass of this browser for this address; null when there is none, it is for another address, or
 * it is too old.
 */
export function readSignupPass(req, email, now = Date.now()) {
  const value = parse(req.headers?.cookie || '')[cookieName()];
  if (!value) return null;
  try {
    const pass = decrypt(value);
    return pass?.use === USE && pass.address === hash(toAddress(email)) && pass.until > now ? pass : null;
  } catch {
    return null;
  }
}

/** Whether this is the code that was sent, compared without telling how much of it is right */
export function isCodeOf(pass, code) {
  const [given, sent] = [sealOf(code, pass), pass.seal].map((seal) => Buffer.from(seal));
  return given.length === sent.length && timingSafeEqual(given, sent);
}
