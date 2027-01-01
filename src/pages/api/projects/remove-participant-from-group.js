/**
 * ============================================
 * POST /api/projects/remove-participant-from-group
 * ============================================
 *
 * Removes a participant from a group, and from its sessions where nothing is recorded of them yet.
 * FIXED: Previously accepted any groupId/participantId without validation.
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { membersStillIn, moveParticipantBetweenGroups } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const groupId = requireId(req.body.groupId, 'The group\'s number');
    const participantId = requireId(req.body.participantId, 'The participant\'s number');

    // Out of the group, and off its sessions where nothing is recorded yet
    const { error, result } = await moveParticipantBetweenGroups({ db: prisma, orgContext: req.orgContext, participantId, fromGroupId: groupId });
    if (error) throw new NotFoundError(error.message);
    if (result.operations[0].count === 0) throw new NotFoundError('Participant not found in this group');

    // Fetch the updated group with all participants
    const updatedGroup = await prisma.groups.findUnique({
      where: { id: groupId },
      include: {
        participants: {
          include: {
            participant: {
              include: {
                participant: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    derpartement: true,
                    profileImg: true,
                  }
                }
              }
            }
          }
        }
      },
    });

    res.status(200).json({
      success: true,
      message: 'Participant removed from group successfully',
      group: { ...updatedGroup, participants: membersStillIn(updatedGroup.participants) },
      affectedEventIds: result.eventsToRemoveFrom
    });
  }
});
