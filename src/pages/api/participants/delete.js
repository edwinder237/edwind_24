/**
 * ============================================
 * DELETE /api/participants/delete
 * ============================================
 *
 * Deletes a participant and all related records.
 * FIXED: Previously deleted any participant without org validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { key } from '../../../lib/api/accepts.js';
import { requireParticipant } from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { participantId: key('The participant') } } },
  DELETE: async (req, res) => {
    const { orgContext } = req;
    const { participantId } = req.query;

    // The participant must be the organisation's own, before anything else
    await requireParticipant(prisma, orgContext.subOrganizationIds, participantId);

    // Soft delete the participant (data retained for audit trail)
    await prisma.participants.update({
      where: { id: participantId },
      data: {
        deletedAt: new Date(),
        deletedBy: orgContext.userId,
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Participant deleted successfully'
    });
  }
});
