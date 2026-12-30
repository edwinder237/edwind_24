import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { eventId } = req.query;

    // Validate required fields
    if (!eventId) {
      return res.status(400).json({
        error: 'Missing required fields',
        details: 'eventId is required as query parameter'
      });
    }

    // The event must belong to a project of the caller's organization
    const event = await requireEvent(req, eventId, { select: { id: true } });
    const ownCourse = { sub_organizationId: { in: readSubOrganizationIds(req.orgContext) } };

    // Get module progress for this event
    const moduleProgress = await prisma.event_module_progress.findMany({
      where: {
        eventId: event.id,
        module: { course: ownCourse }
      },
      include: {
        module: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    // Get activity progress for this event
    const activityProgress = await prisma.event_activity_progress.findMany({
      where: {
        eventId: event.id,
        activity: { module: { course: ownCourse } }
      },
      include: {
        activity: {
          select: {
            id: true,
            title: true,
            moduleId: true
          }
        }
      }
    });

    // Group activity progress by module
    const activityProgressByModule = activityProgress.reduce((acc, progress) => {
      const moduleId = progress.activity.moduleId;
      if (!acc[moduleId]) {
        acc[moduleId] = [];
      }
      acc[moduleId].push(progress);
      return acc;
    }, {});

    // Combine data
    const progressData = {
      modules: moduleProgress.map(mp => ({
        ...mp,
        activities: activityProgressByModule[mp.moduleId] || []
      })),
      totalModules: moduleProgress.length,
      completedModules: moduleProgress.filter(mp => mp.completed).length,
      totalActivities: activityProgress.length,
      completedActivities: activityProgress.filter(ap => ap.completed).length
    };

    res.status(200).json({
      success: true,
      data: progressData
    });
  }
});