import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { arrivalOf } from '../../../lib/signup/arrival.js';
import { arrivalProvenCookie, hasCode } from '../../../lib/signup/arrivalPass.js';
import { checkCode, refuseCode, signupStep } from '../../../lib/signup/codeStep.js';
import { proveArrival } from '../../../lib/signup/provenAddress.js';
import { signInService } from '../../../lib/auth/signInService.js';
import { SIGN_IN } from '../../../lib/signup/signupLimits.js';

/**
 * Checks the code of a first sign-in. With the right one the sign-in service says that the address is
 * verified, and they sign in once more. Nothing is made here, and nobody is signed in by it: this
 * browser only remembers for that sign-in that the code was right.
 */
export default createHandler({
  scope: 'public',
  // What is missing, or isn't a code, is said below, in the words of the page
  accepts: { POST: { body: { code: optional(text('The code')) } } },
  POST: signupStep(async (req, res) => {
    const { pass, account, refused } = await arrivalOf(req);
    if (refused) return refuseCode(res, { refused });

    const checked = await checkCode(req, { email: account.email, pass: hasCode(pass) ? pass : null, use: SIGN_IN });
    if (checked.refused) return refuseCode(res, checked);

    const proven = await proveArrival(signInService(), pass, account);
    if (proven.refused) return refuseCode(res, proven);

    appendSetCookie(res, [arrivalProvenCookie(pass)]);
    return res.status(200).json({ confirmed: true });
  })
});
