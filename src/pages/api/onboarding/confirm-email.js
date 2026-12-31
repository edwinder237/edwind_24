import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie, getVerifiedUserId } from '../../../lib/auth/sessionIdentity.js';
import { checkCode, refuseCode, signupStep } from '../../../lib/signup/codeStep.js';
import { endSession, signInService } from '../../../lib/signup/emailCode.js';
import { answerPaused, NEW_SIGNUPS_PAUSED } from '../../../lib/signup/signupPause.js';
import { clearSignupPass } from '../../../lib/signup/signupPass.js';

/**
 * Checks the code from the email for somebody who is signed in. The sign-in service then says that
 * their address is verified, and the onboarding can go on.
 */
export default createHandler({
  scope: 'auth',
  newcomers: true,
  POST: signupStep(async (req, res) => {
    if (NEW_SIGNUPS_PAUSED) return answerPaused(res);

    const { user, sessionId, refused } = await checkCode(req);
    if (refused) return refuseCode(res, refused);

    await endSession(signInService(), sessionId); // they have one already
    if (user.id !== getVerifiedUserId(req)) return refuseCode(res, 'account');

    appendSetCookie(res, [clearSignupPass()]);
    return res.status(200).json({ confirmed: true });
  })
});
