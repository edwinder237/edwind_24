import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { addressIn, isPausedFor, signupStep } from '../../../lib/signup/codeStep.js';
import { endSession, sendCode, signInService } from '../../../lib/signup/emailCode.js';
import { cleanUpLimits, countOnce } from '../../../lib/signup/signupLimits.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { heldSignupPass, signupPassCookie } from '../../../lib/signup/signupPass.js';

const IS_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const REFUSED = {
  wait: [429, 'Too many codes in a short time. Please wait a minute, then ask for a new one.'],
  limit: [429, 'Too many codes were asked for. Please try again in an hour.'],
  refused: [400, 'We can\'t send a code to this email address. Please check it, or use another one.'],
  unavailable: [503, 'We can\'t send emails right now. Please try again in a few minutes.']
};

/**
 * Sends a code to an email address, the first step of a sign-up. It doesn't look whether somebody has
 * an account with it, and doesn't say so: only who reads the email learns that, in the next step.
 */
export default createHandler({
  scope: 'public',
  POST: signupStep(async (req, res) => {
    if (await isPausedFor(req)) return answerPaused(res);

    const email = addressIn(req);
    if (email.length > 254 || !IS_ADDRESS.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    // The limits come first, and are the same for every address. Not counted is not sent.
    const counted = await countOnce(prisma, 'send', { email, req });
    const [outcome] = counted === 'counted'
      ? await Promise.all([sendCode(signInService(), email), cleanUpLimits(prisma)])
      : [counted];
    if (outcome !== 'sent') {
      const [status, error] = REFUSED[outcome];
      if (status === 429) res.setHeader('Retry-After', outcome === 'limit' ? '3600' : '60');
      return res.status(status).json({ error });
    }

    // A sign-up from before in this browser ends here
    await endSession(signInService(), heldSignupPass(req)?.sessionId);
    appendSetCookie(res, [signupPassCookie({ email })]);
    return res.status(200).json({ sent: true });
  })
});
