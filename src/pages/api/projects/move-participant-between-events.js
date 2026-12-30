import { createHandler } from '../../../lib/api/createHandler';
import { requireProject, requireEvent, requireEnrollee } from '../../../lib/api/orgGuards.js';
import prisma from "../../../lib/prisma";

/**
 * API endpoint for moving a participant between events
 * Removes participant from source event and adds to target event
 */
export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { participantId, fromEventId, toEventId, projectId } = req.body;

    if (!participantId || !toEventId || !projectId) {
      return res.status(400).json({
        error: 'Participant ID, target event ID, and project ID are required'
      });
    }

    // The project must be one of the caller's organization, and the participant
    // and both events must be in that very project.
    const project = await requireProject(req, projectId, { select: { id: true } });
    await requireEnrollee(req, participantId, { projectId: project.id, select: { id: true } });
    await requireEvent(req, toEventId, { projectId: project.id, select: { id: true } });
    if (fromEventId) {
      await requireEvent(req, fromEventId, { projectId: project.id, select: { id: true } });
    }
    const result = await prisma.$transaction(async (tx) => {
      const operations = [];

      // Step 1: Verify the participant belongs to the project
      const participant = await tx.project_participants.findFirst({
        where: {
          id: parseInt(participantId),
          projectId: project.id
        }
      });

      if (!participant) {
        throw new Error(`Participant ${participantId} not found in project ${projectId}`);
      }

      // Step 2: Verify the target event exists and belongs to the project
      const targetEvent = await tx.events.findFirst({
        where: {
          id: parseInt(toEventId),
          projectId: project.id
        }
      });

      if (!targetEvent) {
        throw new Error(`Target event ${toEventId} not found in project ${projectId}`);
      }

      // Step 3: Remove from source event (if specified)
      if (fromEventId) {
        const removeResult = await tx.event_attendees.deleteMany({
          where: {
            enrolleeId: parseInt(participantId),
            eventsId: parseInt(fromEventId)
          }
        });
        
        operations.push({
          type: 'remove',
          eventId: parseInt(fromEventId),
          count: removeResult.count
        });
      }

      // Step 4: Add to target event
      // First check if participant is already attending the target event
      const existingAttendance = await tx.event_attendees.findFirst({
        where: {
          enrolleeId: parseInt(participantId),
          eventsId: parseInt(toEventId)
        }
      });

      if (!existingAttendance) {
        const addResult = await tx.event_attendees.create({
          data: {
            enrolleeId: parseInt(participantId),
            eventsId: parseInt(toEventId),
            attendance_status: 'scheduled',
            attendanceType: 'individual',
            createdAt: new Date(),
            lastUpdated: new Date()
          }
        });
        
        operations.push({
          type: 'add',
          eventId: parseInt(toEventId),
          result: addResult
        });
      } else {
        operations.push({
          type: 'add',
          eventId: parseInt(toEventId),
          result: 'already_attending'
        });
      }

      // Step 5: Get event titles for response message
      const eventTitles = {};
      if (fromEventId) {
        const fromEvent = await tx.events.findUnique({
          where: { id: parseInt(fromEventId) },
          select: { title: true }
        });
        eventTitles.from = fromEvent?.title || `Event ${fromEventId}`;
      }
      
      eventTitles.to = targetEvent.title || `Event ${toEventId}`;
      
      // Fetch updated event data with participants
      const updatedEvents = [];
      
      if (fromEventId) {
        const fromEventUpdated = await tx.events.findUnique({
          where: { id: parseInt(fromEventId) },
          include: {
            event_attendees: {
              include: {
                enrollee: true
              }
            }
          }
        });
        updatedEvents.push({ type: 'from', event: fromEventUpdated });
      }
      
      const toEventUpdated = await tx.events.findUnique({
        where: { id: parseInt(toEventId) },
        include: {
          event_attendees: {
            include: {
              enrollee: true
            }
          }
        }
      });
      updatedEvents.push({ type: 'to', event: toEventUpdated });

      return {
        operations,
        participantId: parseInt(participantId),
        fromEventId: fromEventId ? parseInt(fromEventId) : null,
        toEventId: parseInt(toEventId),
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

    res.status(200).json({
      success: true,
      data: result,
      message: result.fromEventId
        ? `Participant moved from "${result.eventTitles.from}" to "${result.eventTitles.to}"`
        : `Participant added to "${result.eventTitles.to}"`
    });
  }
});