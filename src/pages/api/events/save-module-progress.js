import prisma from '../../../lib/prisma';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent, requireModuleOfEvent } from '../../../lib/api/orgGuards.js';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const {
      eventId,
      moduleId,
      activityIds: tickedActivityIds, // The activities that were completed, as the agenda sends them
      activities = tickedActivityIds, // The same list under its other name
      completed = true
    } = req.body;

    // Validate required fields
    if (!eventId || !moduleId) {
      return res.status(400).json({
        error: 'Missing required fields',
        details: 'eventId and moduleId are required'
      });
    }

    // The event must belong to a project of the caller's organization,
    // and the module must be one of the course that event delivers
    const event = await requireEvent(req, eventId, {
      select: {
        id: true,
        courseId: true,
        title: true,
        projectId: true,
        project: {
          select: { title: true }
        },
        course: {
          select: { authorName: true }
        }
      }
    });
    const module = await requireModuleOfEvent(req, event, moduleId, { select: { id: true } });

    // Only activities of that module are marked; anything else in the list is left out
    const requestedActivityIds = Array.isArray(activities)
      ? [...new Set(activities.map(toRecordId).filter((id) => id !== null))]
      : [];
    const moduleActivities = requestedActivityIds.length === 0
      ? []
      : await prisma.activities.findMany({
          where: { id: { in: requestedActivityIds }, moduleId: module.id },
          select: { id: true }
        });
    const activityIds = moduleActivities.map((activity) => activity.id);

    const completionTime = new Date();
    const results = [];

    // Save activity progress for each completed activity
    if (activityIds.length > 0) {
      for (const activityId of activityIds) {
        try {
          const activityProgress = await prisma.event_activity_progress.upsert({
            where: {
              eventId_activityId: {
                eventId: event.id,
                activityId: activityId
              }
            },
            update: {
              completed: true,
              completedAt: completionTime,
              updatedAt: completionTime
            },
            create: {
              eventId: event.id,
              activityId: activityId,
              completed: true,
              completedAt: completionTime
            }
          });
          results.push({ type: 'activity', data: activityProgress });
        } catch (error) {
          console.error(`Error saving activity progress for activity ${activityId}:`, error);
        }
      }
    }

    // Save module progress
    const moduleProgress = await prisma.event_module_progress.upsert({
      where: {
        eventId_moduleId: {
          eventId: event.id,
          moduleId: module.id
        }
      },
      update: {
        completed,
        completedAt: completed ? completionTime : null,
        updatedAt: completionTime
      },
      create: {
        eventId: event.id,
        moduleId: module.id,
        completed,
        completedAt: completed ? completionTime : null
      },
      include: {
        module: {
          select: {
            title: true,
            courseId: true
          }
        }
      }
    });

    results.push({ type: 'module', data: moduleProgress });

    // Log audit entry for "delivery started" when first progress is recorded for a course
    if (moduleProgress.module?.courseId) {
      const courseId = moduleProgress.module.courseId;

      // Check if this is the first progress entry for this event/course combination
      const existingProgressCount = await prisma.event_module_progress.count({
        where: {
          eventId: event.id,
          module: { courseId: courseId }
        }
      });

      // If this is the first progress (count is 1 after we just created one)
      if (existingProgressCount === 1) {
        // The history shows who started the delivery: the signed-in person
        const triggeredByName = await signedInName(req) || event?.course?.authorName || 'Author';

        await createAuditLog(prisma, {
          courseId: courseId,
          entityType: 'event',
          entityId: event.id,
          actionType: 'delivery_started',
          metadata: {
            title: event?.title || 'Unknown Event',
            moduleTitle: moduleProgress.module.title,
            projectId: event?.projectId,
            projectTitle: event?.project?.title || 'Unknown Project',
            message: 'First participant started - course version is now locked',
          },
          changedBy: req.orgContext.userId,
          changedByName: triggeredByName,
        });
      }
    }

    // Sync course progress for participants in this event
    if (completed && moduleProgress.module?.courseId) {
      try {
        await syncCourseProgressForEvent(event.id, moduleProgress.module.courseId, completionTime);
        results.push({ type: 'courseProgressSync', success: true });
      } catch (syncError) {
        console.error('Error syncing course progress:', syncError);
        results.push({ type: 'courseProgressSync', success: false, error: syncError.message });
      }
    }

    res.status(200).json({
      success: true,
      message: `Module progress saved successfully for event ${event.id}`,
      results
    });
  }
});

/**
 * Sync course progress for all participants in an event
 * When all modules of a course are completed for an event, update courses_enrollee_progress
 */
async function syncCourseProgressForEvent(eventId, courseId, completionTime) {
  // Get the event with its participants
  const event = await prisma.events.findUnique({
    where: { id: parseInt(eventId) },
    include: {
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

  if (!event) {
    return;
  }

  // Get all modules for this course
  const courseModules = await prisma.modules.findMany({
    where: { courseId: parseInt(courseId) },
    select: { id: true }
  });

  const totalModules = courseModules.length;

  if (totalModules === 0) return;

  // Get completed modules for this event
  const completedModules = await prisma.event_module_progress.findMany({
    where: {
      eventId: parseInt(eventId),
      moduleId: { in: courseModules.map(m => m.id) },
      completed: true
    }
  });

  const completedCount = completedModules.length;
  const isFullyCompleted = completedCount >= totalModules;

  // Collect all enrollee IDs from direct attendees and groups
  const enrolleeIds = new Set();

  // Direct attendees
  event.event_attendees?.forEach(attendee => {
    if (attendee.enrolleeId) {
      enrolleeIds.add(attendee.enrolleeId);
    }
  });

  // Group participants
  event.event_groups?.forEach(eventGroup => {
    eventGroup.groups?.participants?.forEach(groupParticipant => {
      if (groupParticipant.participant?.id) {
        enrolleeIds.add(groupParticipant.participant.id);
      }
    });
  });

  // Update courses_enrollee_progress for each enrollee
  for (const enrolleeId of enrolleeIds) {
    try {
      // Check if progress record exists
      const existingProgress = await prisma.courses_enrollee_progress.findFirst({
        where: {
          enrolleeId: parseInt(enrolleeId),
          courseId: parseInt(courseId)
        }
      });

      if (existingProgress) {
        // Update existing record
        await prisma.courses_enrollee_progress.update({
          where: { id: existingProgress.id },
          data: {
            completed: isFullyCompleted,
            lastUpdated: completionTime
          }
        });
      } else {
        // Create new record
        await prisma.courses_enrollee_progress.create({
          data: {
            enrolleeId: parseInt(enrolleeId),
            courseId: parseInt(courseId),
            completed: isFullyCompleted,
            lastUpdated: completionTime
          }
        });
      }
    } catch (enrolleeError) {
      console.error(`Error updating progress for enrollee ${enrolleeId}:`, enrolleeError);
    }
  }
}