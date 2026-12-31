import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';
import { arrivalOf, sendArrivalCode } from '../../../lib/signup/arrival.js';
import { arrivalCodeCookie, hasCode } from '../../../lib/signup/arrivalPass.js';
import { refuseCode, refuseToSend, signupStep } from '../../../lib/signup/codeStep.js';
import { countOnce, SIGN_IN } from '../../../lib/signup/signupLimits.js';
import { makeCode } from '../../../lib/signup/signupPass.js';

/**
 * Asks for a code at a first sign-in with an address that isn't verified. The page asks by itself when
 * it opens, and then only the first time counts; with `again` a new one is sent. The answer is the same
 * for everybody, and so is the time it takes (arrival.js).
 */
export default createHandler({
  scope: 'public',
  POST: signupStep(async (req, res) => {
    const { pass, account, refused } = await arrivalOf(req);
    if (refused) return refuseCode(res, { refused });
    if (req.body?.again !== true && hasCode(pass)) return res.status(200).json({ asked: true });

    // The limits come first, and are the same for every address. Not counted is not sent.
    const counted = await countOnce(prisma, 'send', { email: account.email, req, use: SIGN_IN });
    if (counted.refused) return refuseToSend(res, counted.refused);

    const sent = { code: makeCode(), emailId: counted.emailId };
    await sendArrivalCode(account, sent);
    // Without an email too: a code that nobody was told, so that each one they try is wrong
    appendSetCookie(res, [arrivalCodeCookie(pass, sent)]);
    return res.status(200).json({ asked: true });
  })
});
