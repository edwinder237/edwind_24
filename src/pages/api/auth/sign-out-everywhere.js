import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { buildClearSessionCookies, getVerifiedUserId } from '../../../lib/auth/sessionIdentity.js';
import { endAllSignIns } from '../../../lib/auth/signIns.js';
import { endSessionsAtService } from '../../../lib/signup/provenAddress.js';

/** Ends every sign-in of the caller, the one in this browser too */
export default createHandler({
  scope: 'auth',
  POST: async (req, res) => {
    const person = await prisma.user.findUnique({ where: { workos_user_id: getVerifiedUserId(req) }, select: { id: true, workos_user_id: true } });
    const isComplete = await endAllSignIns(prisma, person, endSessionsAtService);
    res.setHeader('Set-Cookie', buildClearSessionCookies());
    return res.status(200).json({ success: true, isComplete, isOwn: true });
  }
});
