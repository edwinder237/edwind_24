/**
 * ============================================
 * POST /api/projects/update-group
 * ============================================
 *
 * Updates a group in a project.
 * FIXED: Previously accepted any projectId/groupId without validation.
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersStillIn } from '../../../lib/projects/projectMembers.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    try {
    const groupId = requireId(req.body.groupId, 'The group\'s number');
    const projectId = requireId(req.body.projectId, 'The project\'s number');
    const { updates } = req.body;
    if (updates === null || typeof updates !== 'object') {
      throw new ValidationError('The changes are missing');
    }

    // Verify project ownership
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Check if group exists and belongs to the project
    const existingGroup = await prisma.groups.findFirst({
      where: {
        id: groupId,
        projectId
      }
    });

    if (!existingGroup) {
      throw new NotFoundError('Group not found or does not belong to this project');
    }

    // Check if group name is unique within the project (if name is being updated)
    if (updates.groupName && updates.groupName !== existingGroup.groupName) {
      const existingGroupWithName = await prisma.groups.findFirst({
        where: {
          groupName: updates.groupName,
          projectId,
          NOT: {
            id: groupId
          }
        }
      });

      if (existingGroupWithName) {
        throw new ValidationError('Group name already exists in this project');
      }
    }

    // Update the group
    const updatedGroup = await prisma.groups.update({
      where: { id: groupId },
      data: {
        ...(updates.groupName && { groupName: updates.groupName }),
        ...(updates.chipColor && { chipColor: updates.chipColor })
      },
      include: {
        participants: {
          include: {
            participant: true,
          },
        },
      },
    });

    // Fetch all groups for this project to return complete list
    const allProjectGroups = await prisma.groups.findMany({
      where: { projectId },
      include: {
        participants: {
          include: {
            participant: true,
          },
        },
      },
    });

    const shown = (group) => ({ ...group, participants: membersStillIn(group.participants) });
    const result = {
      updatedGroup: shown(updatedGroup),
      allProjectGroups: allProjectGroups.map(shown),
      projectId
    };

    res.status(200).json(result);
    } catch (error) {
      logFailure('Error updating group:', error, req);
      throw error;
    }
  }
});