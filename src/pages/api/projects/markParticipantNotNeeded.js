/**
 * ============================================
 * POST /api/projects/markParticipantNotNeeded
 * ============================================
 *
 * Marks a participant as "not needed" for all events of a specific course.
 * This gives them attendance_status = 'not_needed' on all course events where
 * nothing else is recorded of them (present, late, absent).
 *
 * Can also unmark (revert) by deleting those records.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { id, oneOf, optional } from '../../../lib/api/accepts.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        courseId: id('The course\'s number'),
        enrolleeId: id('The participant\'s number'),
        projectId: id('The project\'s number'),
        action: optional(oneOf('The action', ['mark', 'unmark'])) // left out: mark
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;

    try {
    const { courseId, enrolleeId, projectId, action } = req.body;

    // Verify project ownership
    const project = await scopedFindUnique(orgContext, 'projects', {
      where: { id: projectId }
    });

    if (!project) {
      throw new NotFoundError('Project not found');
    }

    // Verify participant belongs to this project
    // enrolleeId is actually project_participants.id
    const participant = await prisma.project_participants.findFirst({
      where: {
        id: enrolleeId,
        projectId,
        status: { not: 'removed' }
      }
    });

    if (!participant) {
      throw new NotFoundError('Participant not found in this project');
    }

    // Find all events for this course in the project
    const courseEvents = await prisma.events.findMany({
      where: {
        projectId,
        courseId
      },
      select: { id: true }
    });

    if (courseEvents.length === 0) {
      throw new NotFoundError('No events found for this course in the project');
    }

    const eventIds = courseEvents.map(e => e.id);

    if (action !== 'unmark') {
      // In one step: a planned place becomes "not needed", and so does a session they aren't on. What is recorded stays
      const eventsUpdated = await prisma.$transaction(async (tx) => {
        const planned = await tx.event_attendees.updateMany({
          where: { eventsId: { in: eventIds }, enrolleeId, attendance_status: 'scheduled' },
          data: { attendance_status: 'not_needed', updatedby: orgContext.userId }
        });
        const added = await tx.event_attendees.createMany({
          data: eventIds.map((eventsId) => ({
            eventsId,
            enrolleeId,
            attendanceType: 'individual',
            attendance_status: 'not_needed',
            createdBy: orgContext.userId,
            updatedby: orgContext.userId
          })),
          skipDuplicates: true
        });
        return planned.count + added.count;
      });

      return res.status(200).json({
        message: 'Participant marked as not needed for all course events',
        eventsUpdated
      });

    } else {
      // Unmark: Delete all "not_needed" records for this participant and course events
      const deleteResult = await prisma.event_attendees.deleteMany({
        where: {
          eventsId: { in: eventIds },
          enrolleeId: enrolleeId,
          attendance_status: 'not_needed'
        }
      });

      return res.status(200).json({
        message: 'Participant unmarked from not needed status',
        eventsUpdated: deleteResult.count
      });
    }

    } catch (error) {
      logFailure('Error marking participant as not needed:', error, req);
      throw error;
    }
  }
});
