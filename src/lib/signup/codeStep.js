/**
 * The step in which somebody types in the code from their email, the same at a sign-up, at a first
 * sign-in (arrival.js) and for a person who is signed in with an address that was never verified.
 */
import prisma from '../prisma.js';
import { isPlatformAdmin } from '../auth/platformAdmins.js';
import { getVerifiedUserId } from '../auth/sessionIdentity.js';
import { AppError } from '../errors/index.js';
import { reasonOf } from '../users/newUsers.js';
import { countOnce } from './signupLimits.js';
import { NEW_SIGNUPS_PAUSED } from './signupPause.js';
import { isCodeOf, readSignupPass } from './signupPass.js';

const REFUSED = {
  wrong: [400, 'This isn\'t the right code. Please check the newest email and try again.'],
  old: [400, 'This code is too old. Please ask for a new one.'],
  wait: [429, 'Too many tries in a short time. Please wait a minute, then try again.'],
  limit: [429, (hours) => `Too many codes were tried. Please try again in ${hours > 1 ? `${hours} hours` : 'an hour'}.`],
  unavailable: [503, 'We can\'t check the code right now. Please try again in a moment.'],
  again: [403, 'This took too long. Please sign in again.'],
  account: [409, 'There already is an account or an invitation for this email address. Please sign in, or use the link in your invitation.'],
};

/**
 * A route of the sign-up or the onboarding. When something fails that it didn't expect, only a code
 * goes into the log: the text of a database error can hold a name or an address.
 */
export const signupStep = (step) => async (req, res) => {
  try {
    return await step(req, res);
  } catch (error) {
    if (error instanceof AppError) throw error; // made for the person who gets it, and not logged
    console.error('A step of the sign-up failed:', reasonOf(error));
    return res.status(500).json({ error: 'Something went wrong. Please try again in a moment.' });
  }
};

/** The email address in a request, or an empty text */
export const addressIn = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim() : '');

/** Six digits, however they were typed or pasted; null for anything else */
function toCode(given) {
  const code = typeof given === 'string' ? given.replace(/[\s-]/g, '') : '';
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * Checks the code in a request against the one that was sent for this browser and this address. Each
 * try is counted first, per address: another cookie or a newer code gives no extra ones. Only the
 * newest code for an address works.
 * @param {Object} req
 * @param {{ email: string, pass: Object|null, use?: Object }} [sent] - Which code it should be: the one of a
 *   sign-up when it isn't given
 * @returns {Promise<{ refused?: 'wrong'|'old'|'limit'|'wait'|'unavailable', hours?: number }>} Without
 *   `refused`: the code is right
 */
export async function checkCode(req, { email, pass, use } = { email: addressIn(req), pass: readSignupPass(req, addressIn(req)) }) {
  const code = toCode(req.body?.code);
  if (!code) return { refused: 'wrong' };
  if (!pass?.seal) return { refused: 'old' };
  const counted = await countOnce(prisma, 'try', { email, req, use, emailId: pass.emailId });
  if (counted.refused) return counted;
  if (counted.isOld) return { refused: 'old' };
  return isCodeOf(pass, code) ? {} : { refused: 'wrong' };
}

export function refuseCode(res, { refused: reason, hours }) {
  const [status, error] = REFUSED[reason];
  if (status === 429) res.setHeader('Retry-After', String(reason === 'limit' ? hours * 3600 : 60));
  return res.status(status).json({ error: typeof error === 'function' ? error(hours) : error, reason });
}

const NOT_SENT = {
  limit: [429, 'Too many codes were asked for. Please try again in an hour.'],
  full: [503, 'We can\'t send a code right now. Please try again later.'],
  wait: [429, 'Too many codes in a short time. Please wait a minute, then ask for a new one.'],
  refused: [400, 'We can\'t send a code to this email address. Please check it, or use another one.'],
  unavailable: [503, 'We can\'t send emails right now. Please try again in a few minutes.'],
};

/** The answer to somebody who asked for a code, when none is sent */
export function refuseToSend(res, reason) {
  const [status, error] = NOT_SENT[reason];
  if (['limit', 'full', 'wait'].includes(reason)) res.setHeader('Retry-After', reason === 'wait' ? '60' : '3600');
  return res.status(status).json({ error });
}

/**
 * Whether sign-ups are paused for this request. A platform admin who is signed in can try one, with
 * another address of their own. Everybody else waits.
 */
export async function isPausedFor(req) {
  if (!NEW_SIGNUPS_PAUSED) return false;
  const userId = getVerifiedUserId(req);
  if (!isPlatformAdmin(userId)) return true;
  const account = await prisma.user.findUnique({ where: { workos_user_id: userId }, select: { isActive: true } });
  return account?.isActive !== true;
}
