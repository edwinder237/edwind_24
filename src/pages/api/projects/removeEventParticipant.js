/**
 * ============================================
 * POST /api/projects/removeEventParticipant
 * ============================================
 *
 * Removes a participant from an event: the number is the one of their enrolment in the project.
 * FIXED: Previously accepted any eventId/participantId without validation.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { eventId: id('The event\'s number'), participantId: id('The participant\'s number') } } },
  POST: async (req, res) => {
    try {
    const { eventId, participantId } = req.body;

    await requireEvent(req, eventId, { select: { id: true } });

    // Find the existing attendee record
    const existingAttendee = await req.db.event_attendees.findFirst({
      where: {
        eventsId: eventId,
        enrolleeId: participantId
      }
    });

    if (!existingAttendee) {
      throw new NotFoundError('Participant not found in this event');
    }

    // Remove participant from event
    await req.db.event_attendees.delete({
      where: {
        id: existingAttendee.id
      }
    });

    return res.status(200).json({
      message: 'Participant removed from event successfully'
    });

    } catch (error) {
      logFailure('Error removing participant from event:', error, req);
      throw error;
    }
  }
});
