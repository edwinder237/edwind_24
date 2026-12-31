/**
 * ============================================
 * POST /api/projects/remove-participant-from-group
 * ============================================
 *
 * Removes a participant from a group.
 * FIXED: Previously accepted any groupId/participantId without validation.
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    try {
    const groupId = requireId(req.body.groupId, 'The group\'s number');
    const participantId = requireId(req.body.participantId, 'The participant\'s number');

    // Get group and verify it belongs to a project in user's org
    const group = await prisma.groups.findUnique({
      where: { id: groupId },
      select: { id: true, projectId: true }
    });

    if (!group) {
      throw new NotFoundError('Group not found');
    }

    // Verify project ownership (validates group ownership)
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: group.projectId }
    });

    if (!project) {
      throw new NotFoundError('Group not found');
    }

    // Remove participant from group
    const deletedRelation = await prisma.group_participants.deleteMany({
      where: {
        groupId,
        participantId,
      },
    });

    if (deletedRelation.count === 0) {
      throw new NotFoundError('Participant not found in this group');
    }

    // CASCADE: Remove participant from events where they were added via this group
    const eventGroups = await prisma.event_groups.findMany({
      where: { groupId },
      select: { eventsId: true }
    });

    const affectedEventIds = [];
    for (const eg of eventGroups) {
      // Check if participant is in any OTHER group assigned to this event
      const otherGroupMembership = await prisma.event_groups.findFirst({
        where: {
          eventsId: eg.eventsId,
          groupId: { not: groupId },
          groups: {
            participants: {
              some: { participantId }
            }
          }
        }
      });

      // Only remove if not in any other group for this event
      if (!otherGroupMembership) {
        await prisma.event_attendees.deleteMany({
          where: {
            eventsId: eg.eventsId,
            enrolleeId: participantId
          }
        });
        affectedEventIds.push(eg.eventsId);
      }
    }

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
      group: updatedGroup,
      affectedEventIds
    });
    } catch (error) {
      logFailure('Error removing participant from group:', error, req);
      throw error;
    }
  }
});
