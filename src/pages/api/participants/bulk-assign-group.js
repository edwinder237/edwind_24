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
import { id, listOf, orNone } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { assignParticipantsToGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        participantIds: listOf('The list of participants', id('a participant\'s number'), { max: 5_000, filled: true }),
        projectId: id('The project\'s number'),
        groupId: orNone(id('The group\'s number')) // null: out of all of them
      }
    }
  },
  POST: async (req, res) => {
    const { participantIds, projectId, groupId } = req.body;

    const { error, result } = await assignParticipantsToGroup({ db: prisma, orgContext: req.orgContext, projectId, participantIds, groupId });
    if (error) throw new NotFoundError(error.message);

    return res.status(200).json({
      success: true,
      ...result
    });
  }
});
