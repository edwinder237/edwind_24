/**
 * ============================================
 * POST /api/projects/markParticipantNotNeeded
 * ============================================
 *
 * Marks a participant as "not needed" for all events of a specific course.
 * This creates event_attendees records with attendance_status = 'not_needed'
 * for all course events that the participant doesn't already have a record for.
 *
 * Can also unmark (revert) by deleting those records.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireId } from '../../../lib/api/requestFields.js';
import { scopedFindUnique } from '../../../lib/prisma/scopedQueries.js';
import { ValidationError, NotFoundError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { orgContext } = req;

    try {
    const courseId = requireId(req.body.courseId, 'The course\'s number');
    const enrolleeId = requireId(req.body.enrolleeId, 'The participant\'s number');
    const projectId = requireId(req.body.projectId, 'The project\'s number');
    const { action = 'mark' } = req.body;

    if (!['mark', 'unmark'].includes(action)) {
      throw new ValidationError('Action must be "mark" or "unmark"');
    }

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
        projectId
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

    if (action === 'mark') {
      // Create "not_needed" records for all events that don't have one
      const results = await Promise.all(
        eventIds.map(async (eventId) => {
          // Check if record already exists
          const existing = await prisma.event_attendees.findFirst({
            where: {
              eventsId: eventId,
              enrolleeId: enrolleeId
            }
          });

          if (existing) {
            // If existing record is not 'not_needed', update it
            if (existing.attendance_status !== 'not_needed') {
              return prisma.event_attendees.update({
                where: { id: existing.id },
                data: {
                  attendance_status: 'not_needed',
                  updatedby: orgContext.userId
                }
              });
            }
            return existing; // Already marked as not_needed
          }

          // Create new record with not_needed status
          return prisma.event_attendees.create({
            data: {
              eventsId: eventId,
              enrolleeId: enrolleeId,
              attendanceType: 'individual',
              attendance_status: 'not_needed',
              createdBy: orgContext.userId,
              updatedby: orgContext.userId
            }
          });
        })
      );

      return res.status(200).json({
        message: 'Participant marked as not needed for all course events',
        eventsUpdated: results.length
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
