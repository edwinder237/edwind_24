import { createHandler } from '../../../lib/api/createHandler';
import { text, trimmed } from '../../../lib/api/accepts.js';
import { withOwnLinks } from '../../../lib/participants/toolAccessScope';

/**
 * POST /api/participants/check-training-recipient: which client one of the organization's own people belongs to, for
 * the window that adds somebody to a project. It only reads; the address is in the body, so it isn't part of a link.
 */
export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { email: trimmed(text('The email address')) } } },
  POST: async (req, res) => {
    const participant = await req.db.participants.findFirst({
      where: { email: req.body.email.toLowerCase() },
      select: { trainingRecipientId: true, training_recipient: { select: { name: true, sub_organizationId: true } } }
    });
    if (!participant) return res.status(200).json({ success: true, participant: null });

    const { trainingRecipientId, training_recipient: recipient } = withOwnLinks(participant, req.orgContext.subOrganizationIds);
    return res.status(200).json({ success: true, participant: { trainingRecipientId, training_recipient: recipient && { name: recipient.name } } });
  }
});
