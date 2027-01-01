import prisma from '../../../../../lib/prisma';
import { createHandler } from '../../../../../lib/api/createHandler';
import { text } from '../../../../../lib/api/accepts.js';
import { isPlatformAdmin } from '../../../../../lib/auth/platformAdmins.js';
import { buildClearSessionCookies } from '../../../../../lib/auth/sessionIdentity.js';
import { endAllSignIns } from '../../../../../lib/auth/signIns.js';
import { isOneOf, isOnIn, MEMBERSHIPS } from '../../../../../lib/organization/organizationPeople.js';
import { endSessionsAtService } from '../../../../../lib/signup/provenAddress.js';

/**
 * Ends every sign-in of one of the organization's people who is on here. Who may do it is who may switch them off (index.js). A
 * sign-in is one for the whole account, so it ends for every organization of theirs. They can sign in again.
 */
export default createHandler({
  scope: 'admin',
  accepts: { POST: { query: { id: text('The person\'s number') } } },
  POST: async (req, res) => {
    const person = await prisma.user.findUnique({
      where: { id: req.query.id },
      select: { id: true, workos_user_id: true, sub_organizationId: true, isActive: true, organization_memberships: MEMBERSHIPS }
    });
    if (!person) return res.status(404).json({ error: 'User not found' });
    if (!await isOneOf(prisma, person, req.orgContext)) return res.status(403).json({ error: 'User does not belong to your organization' });
    if (isPlatformAdmin(person.workos_user_id)) return res.status(403).json({ error: 'This account can\'t be signed out here' });

    if (!person.workos_user_id) return res.status(400).json({ error: 'This person has not signed in yet' });
    // Their account may go on in another organization, where it isn't this admin's
    if (!isOnIn(person, req.orgContext.organizationId)) return res.status(403).json({ error: 'This person is switched off here' });

    const isOwn = person.workos_user_id === req.orgContext.userId;
    const isComplete = await endAllSignIns(prisma, person, endSessionsAtService);
    if (isOwn) res.setHeader('Set-Cookie', buildClearSessionCookies());
    return res.status(200).json({ success: true, isComplete, isOwn });
  }
});
