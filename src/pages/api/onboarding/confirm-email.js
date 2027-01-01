import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie, getVerifiedUserId } from '../../../lib/auth/sessionIdentity.js';
import { addressIn, checkCode, refuseCode, signupStep } from '../../../lib/signup/codeStep.js';
import { proveOwnAccount } from '../../../lib/signup/provenAddress.js';
import { signInService } from '../../../lib/auth/signInService.js';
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

    const checked = await checkCode(req);
    if (checked.refused) return refuseCode(res, checked);

    const proven = await proveOwnAccount(signInService(), getVerifiedUserId(req), addressIn(req));
    if (proven.refused) return refuseCode(res, proven);

    appendSetCookie(res, [clearSignupPass()]);
    return res.status(200).json({ confirmed: true });
  })
});
