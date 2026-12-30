/**
 * ============================================
 * POST /api/projects/add-participant-to-group
 * ============================================
 *
 * Adds a participant to a group. The group must belong to the signed-in
 * organization, and the participant must be enrolled in the group's project.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { addParticipantToGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { groupId, participantId } = req.body;

    const outcome = await addParticipantToGroup({
      db: prisma,
      orgContext: req.orgContext,
      groupId,
      participantId
    });

    if (outcome.error) {
      throw outcome.error.status === 404 ? new NotFoundError(outcome.error.message) : new ValidationError(outcome.error.message);
    }

    res.status(200).json({
      success: true,
      message: 'Participant added to group successfully',
      group: outcome.group,
      affectedEventIds: outcome.affectedEventIds
    });
  }
});
