/**
 * ============================================
 * POST /api/projects/remove-group
 * ============================================
 *
 * Removes a group from a project and all related records.
 * FIXED: Previously accepted any groupId without validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersOfGroups, takeOffWithoutGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;
    const { updatedGroups, index, projectId } = req.body;

    try {
    const groupId = requireId(req.body.groupId, 'The group\'s number');

    // Get the group to find its projectId if not provided
    const group = await prisma.groups.findUnique({
      where: { id: groupId },
      select: { projectId: true }
    });

    if (!group) {
      throw new NotFoundError('Group not found');
    }

    // Verify project ownership
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: group.projectId }
    });

    if (!project) {
      throw new NotFoundError('Group not found');
    }

    // Use transaction for atomicity
    await prisma.$transaction(async (tx) => {
      // Whom it brought to which sessions: asked before the links are gone
      const enrolleeIds = await membersOfGroups(tx, [groupId]);
      const links = await tx.event_groups.findMany({ where: { groupId }, select: { eventsId: true } });

      // Delete related records first to avoid foreign key constraint violations

      // 1. Delete from event_groups table
      await tx.event_groups.deleteMany({
        where: { groupId }
      });

      // 2. Delete from group_participants table
      await tx.group_participants.deleteMany({
        where: { groupId }
      });

      // 3. Delete from group_curriculums table
      await tx.group_curriculums.deleteMany({
        where: { groupId }
      });

      // 4. Finally delete the group itself
      await tx.groups.delete({
        where: { id: groupId }
      });

      // 5. Its members go off its sessions where nothing is recorded of them yet
      await takeOffWithoutGroup(tx, { eventIds: links.map((link) => link.eventsId), enrolleeIds });
    });

    const result = {
      newGroupsArray: updatedGroups,
      projectIndex: index,
      deletedGroupId: groupId
    };

    return res.status(200).json({ ...result });
    } catch (error) {
      logFailure('Error deleting group:', error, req);
      throw error;
    }
  }
});