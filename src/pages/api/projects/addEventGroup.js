/**
 * ============================================
 * POST /api/projects/addEventGroup
 * ============================================
 *
 * Adds a group to an event and the people in it as attendees, in one step. The event must belong to the signed-in
 * organization, and the group to the event's project.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { addParticipantsAndGroupsToEvent } from '../../../lib/projects/projectMembers';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { eventId: id('The event\'s number'), groupId: id('The group\'s number') } } },
  POST: async (req, res) => {
    const { eventId, groupId } = req.body;

    const { error, results } = await addParticipantsAndGroupsToEvent({ db: prisma, orgContext: req.orgContext, eventId, groups: [groupId] });
    if (error) throw new NotFoundError(error.message);
    if (results.errors.length > 0) throw new NotFoundError('Group not found in this project');
    const [eventGroup] = results.addedGroups;
    if (!eventGroup) throw new ValidationError('Group is already added to this event');

    return res.status(201).json({ message: 'Group added to event successfully', eventGroup });
  }
});
