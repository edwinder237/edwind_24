import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie, getVerifiedUserId } from '../../../lib/auth/sessionIdentity.js';
import { addressIn, isPausedFor, signupStep } from '../../../lib/signup/codeStep.js';
import { cleanUpLimits, countOnce } from '../../../lib/signup/signupLimits.js';
import { sendSignupMail } from '../../../lib/signup/signupMail.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { codeSentCookie, makeCode } from '../../../lib/signup/signupPass.js';
import { finishEmailUsage } from '../../../lib/usage/emailUsage.js';
import { isSameAddress } from '../../../lib/users/addresses.js';
import { hasRecord } from '../../../lib/users/newUsers.js';

// What a browser takes for an email address. Nothing else: "Name<sam@example.com>" would be a name of
// the visitor's own choice in our email, and one more address for the limits.
const IS_ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

const REFUSED = {
  limit: [429, 'Too many codes were asked for. Please try again in an hour.'],
  full: [503, 'We can\'t send a code right now. Please try again later.'],
  wait: [429, 'Too many codes in a short time. Please wait a minute, then ask for a new one.'],
  refused: [400, 'We can\'t send a code to this email address. Please check it, or use another one.'],
  unavailable: [503, 'We can\'t send emails right now. Please try again in a few minutes.']
};

/** Whether this is the address of the person who is signed in: they confirm it before their onboarding */
async function isTheirOwn(req, email) {
  const userId = getVerifiedUserId(req);
  const own = userId && await prisma.user.findUnique({ where: { workos_user_id: userId }, select: { email: true } });
  return Boolean(own) && isSameAddress(own.email, email);
}

/**
 * Emails a code, the first step of a sign-up. Somebody with an account or an invitation gets an email
 * that says so instead. The answer is the same: only who reads the email learns it.
 */
export default createHandler({
  scope: 'public',
  POST: signupStep(async (req, res) => {
    if (await isPausedFor(req)) return answerPaused(res);

    const email = addressIn(req);
    if (email.length > 254 || !IS_ADDRESS.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    const refuse = (reason) => {
      const [status, error] = REFUSED[reason];
      if (['limit', 'full', 'wait'].includes(reason)) res.setHeader('Retry-After', reason === 'wait' ? '60' : '3600');
      return res.status(status).json({ error });
    };

    // The limits come first, and are the same for every address. Not counted is not sent.
    const { emailId, refused } = await countOnce(prisma, 'send', { email, req });
    if (refused) return refuse(refused);

    const isTaken = await hasRecord(prisma, { email }) && !await isTheirOwn(req, email);
    const code = makeCode();
    const [{ outcome, reason }] = await Promise.all([sendSignupMail(email, isTaken ? null : code), cleanUpLimits(prisma)]);
    if (reason) await finishEmailUsage({ db: prisma, id: emailId, emailsSent: 0, errorCode: reason });
    if (outcome !== 'sent') return refuse(outcome);

    // With an account too: a code that nobody was told, so that each one they try is wrong
    appendSetCookie(res, [codeSentCookie({ email, code, emailId })]);
    return res.status(200).json({ sent: true });
  })
});
