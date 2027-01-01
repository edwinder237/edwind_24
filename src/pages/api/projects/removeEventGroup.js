/**
 * ============================================
 * POST /api/projects/removeEventGroup
 * ============================================
 *
 * Removes a group from an event, and its members as attendees: not who is in another group of the event too, and not
 * who has something recorded there.
 * FIXED: Previously accepted any eventId/groupId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersOfGroups, takeOffWithoutGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { eventId: id('The event\'s number'), groupId: id('The group\'s number') } } },
  POST: async (req, res) => {
    try {
    const { eventId, groupId } = req.body;

    const event = await requireEvent(req, eventId, { select: { projectId: true } });

    // Verify group belongs to the same project
    const group = await req.db.groups.findFirst({
      where: {
        id: groupId,
        projectId: event.projectId
      }
    });

    if (!group) {
      throw new NotFoundError('Group not found in this project');
    }

    // Check if group is assigned to this event
    const existingEventGroup = await req.db.event_groups.findFirst({
      where: {
        eventsId: eventId,
        groupId
      }
    });

    if (!existingEventGroup) {
      throw new NotFoundError('Group is not assigned to this event');
    }

    // The group leaves, and its members where nothing is recorded of them yet
    await req.db.$transaction(async (tx) => {
      await tx.event_groups.delete({ where: { id: existingEventGroup.id } });
      await takeOffWithoutGroup(tx, { eventIds: [eventId], enrolleeIds: await membersOfGroups(tx, [groupId]) });
    });

    return res.status(200).json({
      message: 'Group removed from event successfully',
      removedEventGroupId: existingEventGroup.id
    });

    } catch (error) {
      logFailure('Error removing group from event:', error, req);
      throw error;
    }
  }
});
