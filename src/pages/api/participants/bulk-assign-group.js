/**
 * ============================================
 * POST /api/participants/bulk-assign-group
 * ============================================
 *
 * Assigns participants to a group (or removes from all groups).
 * Uses project_participants IDs since group_participants links to project_participants.
 *
 * Body:
 * - participantIds (required): Array of project_participant IDs
 * - groupId (required): Group ID to assign (null to remove from all groups)
 * - projectId (required): Project ID for validation
 *
 * Response:
 * {
 *   success: true,
 *   assignedCount: number,
 *   removedCount: number
 * }
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { assignParticipantsToGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    if (!Array.isArray(req.body.participantIds) || req.body.participantIds.length === 0) {
      throw new ValidationError('participantIds array is required and must not be empty');
    }

    const participantIds = req.body.participantIds.map((id) => requireId(id, 'A participant\'s number'));
    const projectId = requireId(req.body.projectId, 'The project\'s number');
    // Without a group on purpose: out of all of them
    const groupId = req.body.groupId === null ? null : requireId(req.body.groupId, 'The group\'s number');

    const { error, result } = await assignParticipantsToGroup({ db: prisma, orgContext: req.orgContext, projectId, participantIds, groupId });
    if (error) throw new NotFoundError(error.message);

    return res.status(200).json({
      success: true,
      ...result
    });
  }
});
