/**
 * ============================================
 * POST /api/projects/remove-group
 * ============================================
 *
 * Removes a group from a project of the signed-in organization, with all its links.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersOfGroups, takeOffWithoutGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { groupId: id('The group\'s number') } } },
  POST: async (req, res) => {
    const { groupId } = req.body;

    try {
    const group = await req.db.groups.findFirst({ where: { id: groupId }, select: { id: true } });
    if (!group) {
      throw new NotFoundError('Group not found');
    }

    // Use transaction for atomicity
    await req.db.$transaction(async (tx) => {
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

    return res.status(200).json({ deletedGroupId: groupId });
    } catch (error) {
      logFailure('Error deleting group:', error, req);
      throw error;
    }
  }
});
