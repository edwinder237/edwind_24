import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { addressIn, checkCode, isPausedFor, refuseCode, signupStep } from '../../../lib/signup/codeStep.js';
import { accountFor, proveAccount } from '../../../lib/signup/provenAddress.js';
import { signInService } from '../../../lib/auth/signInService.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { clearSignupPass, signupPassCookie } from '../../../lib/signup/signupPass.js';
import { hasRecord } from '../../../lib/users/newUsers.js';

/**
 * Checks the code from the email. The right one proves that the address is theirs: the sign-in service
 * then has an account for it, and the browser holds a pass for the last step of the sign-up. We make no
 * record yet, and nothing changes for somebody who has one already, or was invited.
 */
export default createHandler({
  scope: 'public',
  // What is missing, or isn't a code, is said below, in the words of the page
  accepts: { POST: { body: { email: optional(text('The email address')), code: optional(text('The code')) } } },
  POST: signupStep(async (req, res) => {
    if (await isPausedFor(req)) return answerPaused(res);

    const checked = await checkCode(req);
    if (checked.refused) return refuseCode(res, checked);

    const email = addressIn(req);
    const found = await accountFor(signInService(), email);
    if (found.refused) return refuseCode(res, found);
    if (await hasRecord(prisma, found.account ?? { email })) {
      appendSetCookie(res, [clearSignupPass()]);
      return refuseCode(res, { refused: 'account' });
    }
    const proven = await proveAccount(signInService(), email, found.account);
    if (proven.refused) return refuseCode(res, proven);

    appendSetCookie(res, [signupPassCookie({ email, userId: proven.account.id })]);
    return res.status(200).json({ confirmed: true });
  })
});
