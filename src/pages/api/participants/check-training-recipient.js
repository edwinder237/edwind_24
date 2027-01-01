import { createHandler } from '../../../lib/api/createHandler';
import { text, trimmed } from '../../../lib/api/accepts.js';
import { withOwnLinks } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { email: trimmed(text('The email address')) } } },
  GET: async (req, res) => {
    // One of the organization's own people with this address
    const participant = await req.db.participants.findFirst({
      where: { email: req.query.email.toLowerCase() },
      include: {
        training_recipient: {
          select: {
            id: true,
            name: true,
            sub_organizationId: true
          }
        }
      }
    });

    return res.status(200).json({
      success: true,
      participant: participant && withOwnLinks(participant, req.orgContext.subOrganizationIds)
    });
  }
});
