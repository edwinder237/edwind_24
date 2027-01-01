/**
 * ============================================
 * POST /api/projects/update-group
 * ============================================
 *
 * Changes the name or the colour of a group in a project of the signed-in organization.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, id, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersStillIn } from '../../../lib/projects/projectMembers.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        groupId: id('The group\'s number'),
        updates: recordOf('What to change', {
          groupName: optional(text('the name'), { empty: STAYS }),
          chipColor: optional(text('the colour'), { empty: STAYS })
        })
      }
    }
  },
  POST: async (req, res) => {
    const { projectId, groupId, updates } = req.body;

    try {
    const project = await req.db.projects.findFirst({ where: { id: projectId }, select: { id: true } });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Check if group exists and belongs to the project
    const existingGroup = await req.db.groups.findFirst({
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
      const existingGroupWithName = await req.db.groups.findFirst({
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
    const updatedGroup = await req.db.groups.update({
      where: { id: groupId },
      data: {
        groupName: updates.groupName,
        chipColor: updates.chipColor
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
    const allProjectGroups = await req.db.groups.findMany({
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
