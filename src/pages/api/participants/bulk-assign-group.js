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

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
  const { orgContext } = req;

  if (!Array.isArray(req.body.participantIds) || req.body.participantIds.length === 0) {
    throw new ValidationError('participantIds array is required and must not be empty');
  }

  const participantIds = req.body.participantIds.map((id) => requireId(id, 'A participant\'s number'));
  const projectId = requireId(req.body.projectId, 'The project\'s number');
  // Without a group on purpose: out of all of them
  const groupId = req.body.groupId === null ? null : requireId(req.body.groupId, 'The group\'s number');

    // Verify the project belongs to the user's organization
    const project = await prisma.projects.findFirst({
      where: {
        id: projectId,
        sub_organizationId: {
          in: orgContext.subOrganizationIds
        }
      },
      select: { id: true }
    });

    if (!project) {
      throw new NotFoundError('Project not found or not accessible');
    }

    // Verify all project_participants exist and belong to this project
    const existingParticipants = await prisma.project_participants.findMany({
      where: {
        id: {
          in: participantIds
        },
        projectId
      },
      select: {
        id: true
      }
    });

    const foundIds = existingParticipants.map(p => p.id);
    const missingIds = participantIds.filter(id => !foundIds.includes(id));

    if (missingIds.length > 0) {
      throw new NotFoundError(`Project participants not found: ${missingIds.join(', ')}`);
    }

    let result = { assignedCount: 0, removedCount: 0 };

    if (groupId === null) {
      // Remove participants from all groups
      const deleteResult = await prisma.group_participants.deleteMany({
        where: {
          participantId: {
            in: participantIds
          }
        }
      });
      result.removedCount = deleteResult.count;
    } else {
      // Verify the group exists and belongs to the project
      const group = await prisma.groups.findFirst({
        where: {
          id: groupId,
          projectId
        },
        select: { id: true, groupName: true }
      });

      if (!group) {
        throw new NotFoundError('Group not found or does not belong to this project');
      }

      // Get existing group assignments to avoid duplicates
      const existingAssignments = await prisma.group_participants.findMany({
        where: {
          groupId,
          participantId: {
            in: participantIds
          }
        },
        select: { participantId: true }
      });

      const alreadyAssignedIds = new Set(existingAssignments.map(a => a.participantId));
      const newAssignments = participantIds.filter(id => !alreadyAssignedIds.has(id));

      if (newAssignments.length > 0) {
        // Create new group assignments
        await prisma.group_participants.createMany({
          data: newAssignments.map(participantId => ({
            groupId,
            participantId
          })),
          skipDuplicates: true
        });
        result.assignedCount = newAssignments.length;
      }
    }

    return res.status(200).json({
      success: true,
      ...result
    });
  }
});
