import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { ownsRecord, readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { attendeesStillIn, membersStillIn } from '../../../lib/projects/projectMembers.js';

/**
 * API endpoint to force-sync course progress for an event
 * This will check all completed modules and update courses_enrollee_progress
 */
export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { eventId } = req.body;

    if (!eventId) {
      return res.status(400).json({
        error: 'Missing required fields',
        details: 'eventId is required'
      });
    }

    // The event must belong to a project of the caller's organization
    const event = await requireEvent(req, eventId, {
      include: {
        course: {
          include: {
            modules: { select: { id: true } }
          }
        },
        event_attendees: {
          include: {
            enrollee: true
          }
        },
        event_groups: {
          include: {
            groups: {
              include: {
                participants: {
                  include: {
                    participant: true
                  }
                }
              }
            }
          }
        }
      }
    });

    // A course of another organization, named by an older event, counts as no course
    if (!event.course || !ownsRecord(event.course.sub_organizationId, readSubOrganizationIds(req.orgContext))) {
      return res.status(400).json({ error: 'Event has no linked course' });
    }

    const courseId = event.course.id;
    const totalModules = event.course.modules?.length || 0;

    if (totalModules === 0) {
      return res.status(400).json({ error: 'Course has no modules' });
    }

    // Get completed modules for this event
    const completedModules = await prisma.event_module_progress.findMany({
      where: {
        eventId: event.id,
        moduleId: { in: event.course.modules.map(m => m.id) },
        completed: true
      }
    });

    const completedCount = completedModules.length;
    const isFullyCompleted = completedCount >= totalModules;

    // Collect all enrollee IDs from direct attendees and groups
    const enrolleeIds = new Set();

    // Direct attendees
    attendeesStillIn(event.event_attendees).forEach(attendee => {
      if (attendee.enrolleeId) {
        enrolleeIds.add(attendee.enrolleeId);
      }
    });

    // Group participants
    event.event_groups?.forEach(eventGroup => {
      membersStillIn(eventGroup.groups?.participants ?? []).forEach(groupParticipant => {
        if (groupParticipant.participant?.id) {
          enrolleeIds.add(groupParticipant.participant.id);
        }
      });
    });

    const completionTime = new Date();
    const results = [];

    // Update courses_enrollee_progress for each enrollee
    for (const enrolleeId of enrolleeIds) {
      try {
        const existingProgress = await prisma.courses_enrollee_progress.findFirst({
          where: {
            enrolleeId: parseInt(enrolleeId),
            courseId: parseInt(courseId)
          }
        });

        if (existingProgress) {
          await prisma.courses_enrollee_progress.update({
            where: { id: existingProgress.id },
            data: {
              completed: isFullyCompleted,
              lastUpdated: completionTime
            }
          });
          results.push({ enrolleeId, action: 'updated', completed: isFullyCompleted });
        } else {
          await prisma.courses_enrollee_progress.create({
            data: {
              enrolleeId: parseInt(enrolleeId),
              courseId: parseInt(courseId),
              completed: isFullyCompleted,
              lastUpdated: completionTime
            }
          });
          results.push({ enrolleeId, action: 'created', completed: isFullyCompleted });
        }
      } catch (enrolleeError) {
        logFailure('Error updating progress:', enrolleeError, req);
        results.push({ enrolleeId, action: 'error', error: 'Progress could not be saved. Try again.' });
      }
    }

    res.status(200).json({
      success: true,
      message: `Course progress synced for event ${eventId}`,
      data: {
        courseId,
        courseTitle: event.course.title,
        completedModules: completedCount,
        totalModules,
        isFullyCompleted,
        participantsUpdated: results.filter(r => r.action !== 'error').length,
        results
      }
    });
  }
});
