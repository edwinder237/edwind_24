/**
 * ============================================
 * POST /api/projects/add-group
 * ============================================
 *
 * Creates a new group in a project and syncs with curriculums. The project
 * must belong to the signed-in organization, and members must be enrolled in it.
 */

import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { createGroupWithMembers } from '../../../lib/projects/projectMembers';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { newGroup, index } = req.body;

    // The project is looked up inside the signed-in organization, members are added only when
    // they are enrolled in that project, and the group gets the project's curriculums: one step
    const outcome = await createGroupWithMembers({
      db: prisma,
      orgContext: req.orgContext,
      projectId: req.body.projectId,
      newGroup
    });

    if (outcome.error) {
      throw outcome.error.status === 404 ? new NotFoundError(outcome.error.message) : new ValidationError(outcome.error.message);
    }

    const projectId = outcome.projectId;

    const ids = readSubOrganizationIds(req.orgContext);

    // Groups of this project with their members (enrolled in this project) and curriculums
    const groupInclude = {
      participants: {
        where: { participant: { projectId, status: { not: 'removed' } } },
        include: { participant: true }
      },
      group_curriculums: {
        where: { curriculum: { sub_organizationId: { in: ids } } },
        include: { curriculum: true }
      }
    };

    const allProjectGroups = await prisma.groups.findMany({
      where: { projectId },
      include: groupInclude
    });
    const groupWithParticipants = allProjectGroups.find(group => group.id === outcome.groupId) || null;

    // Return format compatible with RTK Query mutation
    const result = {
      success: true,
      group: groupWithParticipants, // RTK Query expects 'group' key
      newGroupsArray: allProjectGroups,
      projectIndex: index,
      createdGroup: groupWithParticipants, // Legacy format for backward compatibility
      projectId
    };

    res.status(201).json(result);
  }
});
