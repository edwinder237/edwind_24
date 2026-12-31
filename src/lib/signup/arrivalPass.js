/**
 * What the browser carries when somebody signed in for the first time and their address isn't proven yet
 * (arrival.js): one encrypted cookie that scripts can't read. It says which account it was, then to which
 * address a code was sent, with a fingerprint of the code, and at last that the code was right.
 * It is no session: all it can do is ask for a code, try one, and spare them another one at the sign-in
 * that follows.
 */
import { hash } from '../crypto/index.js';
import { toAddress } from '../users/addresses.js';
import { CODE_SECONDS, passCookie, sealOf } from './signupPass.js';

/** How long somebody has for all of it, in seconds (30 minutes) */
export const ARRIVAL_SECONDS = 30 * 60;

const { write, read, clear } = passCookie('arrival', 'lax');

/** For the browser that signed in. `isByPassword`: they typed in the password of this account */
export const arrivalCookie = ({ userId, email, isByPassword }, now = Date.now()) => write({
  address: hash(toAddress(email)), userId, isByPassword, ends: now + ARRIVAL_SECONDS * 1000,
}, ARRIVAL_SECONDS);

/** The same with a code. `emailId` is the number it was given when it was counted (signupLimits.js) */
export function arrivalCodeCookie({ address, userId, isByPassword, ends }, { code, emailId }, now = Date.now()) {
  const pass = { address, userId, isByPassword, ends, until: now + CODE_SECONDS * 1000, emailId };
  return write({ ...pass, seal: sealOf(code, pass) }, Math.ceil((ends - now) / 1000));
}

/** Once the code was right, for the sign-in that follows. The account is theirs alone now (proveArrival) */
export const arrivalProvenCookie = ({ address, userId }, now = Date.now()) => write({
  address, userId, isProven: true, ends: now + ARRIVAL_SECONDS * 1000,
}, ARRIVAL_SECONDS);

export const clearArrival = clear;

/** The pass of this browser; null when there is none, or it is too old */
export function readArrival(req, now = Date.now()) {
  const pass = read(req);
  return pass?.userId && pass.ends > now ? pass : null;
}

/** Whether this browser gave the right code for this account, with this address, a moment ago */
export function isProvenHere(req, { id, email }) {
  const pass = readArrival(req);
  return pass?.isProven === true && pass.userId === id && pass.address === hash(toAddress(email));
}

/** Whether a code was sent for this pass and still works */
export const hasCode = (pass, now = Date.now()) => Boolean(pass?.seal) && pass.until > now;
