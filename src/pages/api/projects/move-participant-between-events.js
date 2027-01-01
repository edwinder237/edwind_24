import { createHandler } from '../../../lib/api/createHandler';
import { id, optional } from '../../../lib/api/accepts.js';
import { requireProject, requireEvent, requireEnrollee } from '../../../lib/api/orgGuards.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import prisma from "../../../lib/prisma";
import { attendeesStillIn, takeOffUnlessRecorded } from '../../../lib/projects/projectMembers.js';

/**
 * API endpoint for moving a participant between events
 * Removes participant from source event and adds to target event. What is recorded of them at the source event
 * (present, late, absent, not needed) stays there, and the answer's message says so
 */
export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        participantId: id('The participant\'s number'),
        fromEventId: optional(id('The number of the event to leave')),
        toEventId: id('The number of the event to go to'),
        projectId: id('The project\'s number')
      }
    }
  },
  POST: async (req, res) => {
    const { participantId, fromEventId, toEventId, projectId } = req.body;

    // The project must be one of the caller's organization, and the participant
    // and both events must be in that very project.
    const project = await requireProject(req, projectId, { select: { id: true } });
    const participant = await requireEnrollee(req, participantId, { projectId: project.id });
    if (participant.status === 'removed') throw new NotFoundError('Participant not found');
    const targetEvent = await requireEvent(req, toEventId, { projectId: project.id, select: { id: true, title: true } });
    const sourceEvent = fromEventId
      ? await requireEvent(req, fromEventId, { projectId: project.id, select: { id: true, title: true } })
      : null;

    const result = await prisma.$transaction(async (tx) => {
      const operations = [];

      // Step 1: Remove from source event (if specified)
      let recordedStays = false;
      if (sourceEvent) {
        const { count, stays } = await takeOffUnlessRecorded(tx, { eventId: sourceEvent.id, enrolleeId: participant.id });
        recordedStays = stays;
        operations.push({ type: 'remove', eventId: sourceEvent.id, count });
      }

      // Step 2: Add to target event
      // First check if participant is already attending the target event
      const existingAttendance = await tx.event_attendees.findFirst({
        where: {
          enrolleeId: participant.id,
          eventsId: targetEvent.id
        }
      });

      if (!existingAttendance) {
        const addResult = await tx.event_attendees.create({
          data: {
            enrolleeId: participant.id,
            eventsId: targetEvent.id,
            attendance_status: 'scheduled',
            attendanceType: 'individual',
            createdAt: new Date(),
            lastUpdated: new Date()
          }
        });
        
        operations.push({
          type: 'add',
          eventId: targetEvent.id,
          result: addResult
        });
      } else {
        operations.push({
          type: 'add',
          eventId: targetEvent.id,
          result: 'already_attending'
        });
      }

      // Step 3: Event titles for the response message
      const eventTitles = {};
      if (sourceEvent) {
        eventTitles.from = sourceEvent.title || `Event ${sourceEvent.id}`;
      }
      
      eventTitles.to = targetEvent.title || `Event ${targetEvent.id}`;
      
      // Fetch updated event data with participants
      const updatedEvents = [];
      
      if (sourceEvent) {
        const fromEventUpdated = await tx.events.findUnique({
          where: { id: sourceEvent.id },
          include: {
            event_attendees: {
              include: {
                enrollee: true
              }
            }
          }
        });
        updatedEvents.push({ type: 'from', event: { ...fromEventUpdated, event_attendees: attendeesStillIn(fromEventUpdated.event_attendees) } });
      }
      
      const toEventUpdated = await tx.events.findUnique({
        where: { id: targetEvent.id },
        include: {
          event_attendees: {
            include: {
              enrollee: true
            }
          }
        }
      });
      updatedEvents.push({ type: 'to', event: { ...toEventUpdated, event_attendees: attendeesStillIn(toEventUpdated.event_attendees) } });

      return {
        operations,
        participantId: participant.id,
        fromEventId: sourceEvent ? sourceEvent.id : null,
        toEventId: targetEvent.id,
        recordedStays,
        alreadyThere: Boolean(existingAttendance),
        eventTitles,
        participant: {
          id: participant.id,
          firstName: participant.firstName,
          lastName: participant.lastName,
          email: participant.email
        },
        updatedEvents
      };
    });

    const { from, to } = result.eventTitles;
    const added = result.alreadyThere ? `Participant is already on "${to}"` : `Participant added to "${to}"`;
    let message = added;
    if (result.recordedStays) message = `${added}. What is recorded at "${from}" stays`;
    else if (sourceEvent) message = `Participant moved from "${from}" to "${to}"`;
    res.status(200).json({ success: true, data: result, message });
  }
});
