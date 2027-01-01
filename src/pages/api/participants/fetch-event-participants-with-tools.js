import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import {
  requireEvent,
  eventAttendeesWhere,
  shapeEventParticipants,
} from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { eventId: id('The event\'s number') } } },
  POST: async (req, res) => {
    const subOrganizationIds = req.orgContext.subOrganizationIds;

    // The event must be in a project of the caller's organisation
    const event = await requireEvent(req.db, subOrganizationIds, req.body.eventId);

    // Attendees enrolled in this event's own project, with their tool logins
    const eventAttendees = await req.db.event_attendees.findMany({
      where: eventAttendeesWhere(event.id, event.projectId),
      include: {
        enrollee: {
          include: {
            participant: {
              include: {
                toolAccesses: {
                  where: {
                    isActive: true
                  }
                },
                role: true
              }
            }
          }
        }
      }
    });

    if (eventAttendees.length === 0) {
      return res.status(200).json({
        success: true,
        participants: [],
        message: 'No participants found for this event'
      });
    }

    // The format EmailAccessDialog expects: { id, participant: { firstName, lastName, email, toolAccesses: [...] } }
    const participants = shapeEventParticipants(eventAttendees, subOrganizationIds);

    res.status(200).json({
      success: true,
      participants,
      count: participants.length
    });
  }
});
