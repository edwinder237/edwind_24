/**
 * ============================================
 * POST /api/projects/add-group
 * ============================================
 *
 * Creates a new group in a project and syncs with curriculums. The project
 * must belong to the signed-in organization, and members must be enrolled in it.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id, idOf, listOf, optional, recordOf, text } from '../../../lib/api/accepts.js';
import { MAX_LINKS_PER_REQUEST, createGroupWithMembers } from '../../../lib/projects/projectMembers';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        newGroup: recordOf('The group', {
          groupName: text('its name'),
          chipColor: optional(text('its colour')),
          employees: optional(listOf('the list of its members', idOf('a member\'s number'), { max: MAX_LINKS_PER_REQUEST }))
        })
      }
    }
  },
  POST: async (req, res) => {
    // The project is looked up inside the signed-in organization, members are added only when
    // they are enrolled in that project, and the group gets the project's curriculums: one step
    const outcome = await createGroupWithMembers({
      db: req.db,
      orgContext: req.orgContext,
      projectId: req.body.projectId,
      newGroup: req.body.newGroup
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

    const allProjectGroups = await req.db.groups.findMany({
      where: { projectId },
      include: groupInclude
    });
    const groupWithParticipants = allProjectGroups.find(group => group.id === outcome.groupId) || null;

    // Return format compatible with RTK Query mutation
    const result = {
      success: true,
      group: groupWithParticipants, // RTK Query expects 'group' key
      newGroupsArray: allProjectGroups,
      createdGroup: groupWithParticipants, // Legacy format for backward compatibility
      projectId
    };

    res.status(201).json(result);
  }
});
