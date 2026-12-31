import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { arrivalOf } from '../../../lib/signup/arrival.js';
import { clearArrival, hasCode } from '../../../lib/signup/arrivalPass.js';
import { checkCode, refuseCode, signupStep } from '../../../lib/signup/codeStep.js';
import { proveArrival, signInService } from '../../../lib/signup/provenAddress.js';
import { SIGN_IN } from '../../../lib/signup/signupLimits.js';

/**
 * Checks the code of a first sign-in. With the right one the sign-in service says that the address is
 * verified, and they sign in once more. Nothing is made here, and nobody is signed in by it.
 */
export default createHandler({
  scope: 'public',
  POST: signupStep(async (req, res) => {
    const { pass, account, refused } = await arrivalOf(req);
    if (refused) return refuseCode(res, { refused });

    const checked = await checkCode(req, { email: account.email, pass: hasCode(pass) ? pass : null, use: SIGN_IN });
    if (checked.refused) return refuseCode(res, checked);

    const proven = await proveArrival(signInService(), pass, account);
    if (proven.refused) return refuseCode(res, proven);

    appendSetCookie(res, [clearArrival()]);
    return res.status(200).json({ confirmed: true });
  })
});
