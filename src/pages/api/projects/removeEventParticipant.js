/**
 * ============================================
 * POST /api/projects/removeEventParticipant
 * ============================================
 *
 * Removes a participant from an event.
 * FIXED: Previously accepted any eventId/participantId without validation.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    try {
    const parsedEventId = requireId(req.body.eventId, 'The event\'s number');
    const { participantId } = req.body;

    // participantId could be either:
    // 1. A number (project_participants.id / enrolleeId), also written in digits - used directly
    // 2. A UUID string (participants.id) - need to look up project_participants.id first
    const isNumber = typeof participantId !== 'string' || /^[0-9]*$/.test(participantId);
    let enrolleeId;

    if (isNumber) {
      enrolleeId = requireId(participantId, 'The participant\'s number');
    } else {
      // It's a UUID, need to find the project_participants record

      // Get event to find projectId
      const event = await prisma.events.findUnique({
        where: { id: parsedEventId },
        select: { projectId: true }
      });

      if (!event) {
        throw new NotFoundError('Event not found');
      }

      // Verify project ownership
      const project = await scopedFindUnique(orgContext, 'projects', {
        where: { id: event.projectId }
      });

      if (!project) {
        throw new NotFoundError('Event not found');
      }

      // Find the project_participants record
      const projectParticipant = await prisma.project_participants.findFirst({
        where: {
          participantId: participantId,
          projectId: event.projectId
        },
        select: { id: true }
      });

      if (!projectParticipant) {
        throw new NotFoundError('Participant not enrolled in this project');
      }

      enrolleeId = projectParticipant.id;
    }

    // If we have enrolleeId as integer, still need to validate event ownership
    if (isNumber) {
      const event = await prisma.events.findUnique({
        where: { id: parsedEventId },
        select: { projectId: true }
      });

      if (!event) {
        throw new NotFoundError('Event not found');
      }

      // Verify project ownership
      const project = await scopedFindUnique(orgContext, 'projects', {
        where: { id: event.projectId }
      });

      if (!project) {
        throw new NotFoundError('Event not found');
      }
    }

    // Find the existing attendee record
    const existingAttendee = await prisma.event_attendees.findFirst({
      where: {
        eventsId: parsedEventId,
        enrolleeId: enrolleeId
      }
    });

    if (!existingAttendee) {
      throw new NotFoundError('Participant not found in this event');
    }

    // Remove participant from event
    await prisma.event_attendees.delete({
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
