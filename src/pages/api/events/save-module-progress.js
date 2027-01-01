import prisma from '../../../lib/prisma';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent, requireModuleOfEvent } from '../../../lib/api/orgGuards.js';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { modulesDone } from '../../../lib/learning/courseProgress.js';
import { attendeesStillIn, membersStillIn } from '../../../lib/projects/projectMembers.js';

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
          logFailure(`Error saving activity progress for activity ${activityId}:`, error, req);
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
          changedByName: await signedInName(req),
        });
      }
    }

    // Sync course progress for participants in this event
    if (completed && moduleProgress.module?.courseId) {
      try {
        await saveCourseProgress(event, moduleProgress.module.courseId, completionTime);
        results.push({ type: 'courseProgressSync', success: true });
      } catch (syncError) {
        logFailure('Error syncing course progress:', syncError, req);
        results.push({ type: 'courseProgressSync', success: false, error: 'The course progress could not be updated. Save the module again.' });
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
 * After a module is done in a session: for everybody of that session, whether the course is complete now, over all of
 * their sessions of it in the project. Another project counts for itself.
 */
async function saveCourseProgress(event, courseId, at) {
  const stillHere = { select: { status: true, projectId: true } };
  const [modules, sessions] = await Promise.all([
    prisma.modules.findMany({ where: { courseId }, select: { id: true, activities: { select: { id: true } } } }),
    prisma.events.findMany({
      where: { projectId: event.projectId, courseId },
      select: {
        id: true,
        event_module_progress: { where: { completed: true }, select: { moduleId: true } },
        event_attendees: { select: { enrolleeId: true, enrollee: stillHere } },
        event_groups: { select: { groups: { select: { participants: { select: { participantId: true, participant: stillHere } } } } } }
      }
    })
  ]);

  // Who is in each session, on their own or with a group
  const places = sessions.map((session) => ({
    session,
    people: new Set([
      ...attendeesStillIn(session.event_attendees).filter(({ enrollee }) => enrollee.projectId === event.projectId).map(({ enrolleeId }) => enrolleeId),
      ...membersStillIn(session.event_groups.flatMap(({ groups }) => groups.participants)).filter(({ participant }) => participant.projectId === event.projectId).map(({ participantId }) => participantId)
    ])
  }));
  const people = [...(places.find(({ session }) => session.id === event.id)?.people ?? [])];
  const saved = await prisma.courses_enrollee_progress.findMany({ where: { courseId, enrolleeId: { in: people } }, select: { id: true, enrolleeId: true, completed: true } });

  for (const completed of [true, false]) {
    const these = people.filter((id) => modulesDone(modules, places.filter((place) => place.people.has(id)).map(({ session }) => session)).isDone === completed);
    const rows = these.map((id) => saved.filter(({ enrolleeId }) => enrolleeId === id)).filter((own) => own.length > 0);
    const changed = rows.map((own) => (own.find((row) => row.completed === completed) ?? own[0]).id);
    const added = these.filter((id) => !saved.some(({ enrolleeId }) => enrolleeId === id));
    if (changed.length > 0) await prisma.courses_enrollee_progress.updateMany({ where: { id: { in: changed } }, data: { completed, lastUpdated: at } });
    if (added.length > 0) await prisma.courses_enrollee_progress.createMany({ data: added.map((enrolleeId) => ({ enrolleeId, courseId, completed, lastUpdated: at })), skipDuplicates: true });
  }
}
