import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { checkCode, isPausedFor, refuseCode } from '../../../lib/signup/codeStep.js';
import { endSession, signInService } from '../../../lib/signup/emailCode.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { clearSignupPass, signupPassCookie } from '../../../lib/signup/signupPass.js';
import { findByAddress } from '../../../lib/users/addresses.js';
import { wasDeleted } from '../../../lib/users/newUsers.js';

/**
 * Checks the code from the email. The right one proves that the address is theirs; the browser then
 * holds a pass for the last step of the sign-up. Nothing is created here, and nothing changes for
 * somebody who has a record already, or was invited.
 */
export default createHandler({
  scope: 'public',
  POST: async (req, res) => {
    if (await isPausedFor(req)) return answerPaused(res);

    const { user, sessionId, refused } = await checkCode(req);
    if (refused) return refuseCode(res, refused);

    if (await findByAddress(prisma, user.email, { select: { id: true } }) || await wasDeleted(prisma, user)) {
      await endSession(signInService(), sessionId);
      appendSetCookie(res, [clearSignupPass()]);
      return refuseCode(res, 'account');
    }

    appendSetCookie(res, [signupPassCookie({ email: user.email, userId: user.id, sessionId })]);
    return res.status(200).json({ confirmed: true });
  }
});
