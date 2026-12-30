import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import {
  readNumericId,
  requireEvent,
  eventAttendeesWhere,
  shapeEventParticipants,
} from '../../../lib/participants/toolAccessScope';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const eventId = readNumericId(req.body?.eventId, 'event');
    const subOrganizationIds = req.orgContext.subOrganizationIds;

    // The event must be in a project of the caller's organisation
    const event = await requireEvent(prisma, subOrganizationIds, eventId);

    // Attendees enrolled in this event's own project, with their tool logins
    const eventAttendees = await prisma.event_attendees.findMany({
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
