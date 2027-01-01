import { createHandler } from '../../../lib/api/createHandler';
import { id, idOf, listOf, optional } from '../../../lib/api/accepts.js';
import prisma from '../../../lib/prisma';
import { MAX_LINKS_PER_REQUEST, addParticipantsAndGroupsToEvent } from '../../../lib/projects/projectMembers';

/**
 * Bulk API endpoint for adding multiple participants and groups to an event.
 * The event must belong to the signed-in organization; participants and groups
 * that are not of the event's project are reported and skipped.
 */
export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        eventId: id('The event\'s number'),
        participants: optional(listOf('The list of participants', idOf('a participant\'s number'), { max: MAX_LINKS_PER_REQUEST })),
        groups: optional(listOf('The list of groups', idOf('a group\'s number'), { max: MAX_LINKS_PER_REQUEST }))
      }
    }
  },
  POST: async (req, res) => {
    const { eventId, participants, groups } = req.body;

    const outcome = await addParticipantsAndGroupsToEvent({
      db: prisma,
      orgContext: req.orgContext,
      eventId,
      participants,
      groups
    });

    if (outcome.error) {
      return res.status(outcome.error.status).json({ error: outcome.error.message });
    }

    const { results } = outcome;
    res.status(200).json({
      success: true,
      data: results,
      message: `Added ${results.addedParticipants.length} participants and ${results.addedGroups.length} groups to event`
    });
  }
});
