/**
 * ============================================
 * POST /api/projects/move-participant-between-groups
 * ============================================
 *
 * Moves a participant between groups atomically. The groups must belong to
 * one project of the signed-in organization, and the participant must be
 * enrolled in that project.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { moveParticipantBetweenGroups } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { participantId, fromGroupId, toGroupId } = req.body;

    const outcome = await moveParticipantBetweenGroups({
      db: prisma,
      orgContext: req.orgContext,
      participantId,
      fromGroupId,
      toGroupId
    });

    if (outcome.error) {
      throw outcome.error.status === 404 ? new NotFoundError(outcome.error.message) : new ValidationError(outcome.error.message);
    }

    const { result } = outcome;

    // Generate appropriate success message
    let message;
    if (result.toGroupId && result.fromGroupId) {
      message = `Participant moved from group ${result.fromGroupId} to group ${result.toGroupId}`;
    } else if (result.toGroupId) {
      message = `Participant added to group ${result.toGroupId}`;
    } else {
      message = `Participant removed from group ${result.fromGroupId}`;
    }

    res.status(200).json({
      success: true,
      data: result,
      message
    });
  }
});
