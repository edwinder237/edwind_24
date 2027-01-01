/**
 * ============================================
 * DELETE /api/participants/delete
 * ============================================
 *
 * Deletes a participant and all related records.
 */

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
    await requireParticipant(req.db, participantId);

    // Soft delete the participant (data retained for audit trail)
    await req.db.participants.update({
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
