import prisma from '../../../lib/prisma';
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireEvent, requireModuleOfEvent } from '../../../lib/api/orgGuards.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { eventId: id('The session\'s number'), moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { eventId, moduleId } = req.body;

    // The event must belong to a project of the caller's organization,
    // and the module must be one of the course that event delivers
    const event = await requireEvent(req, eventId, { select: { id: true, courseId: true } });
    const module = await requireModuleOfEvent(req, event, moduleId, { select: { id: true } });

    // Delete module progress for this event and module
    await prisma.event_module_progress.deleteMany({
      where: {
        eventId: event.id,
        moduleId: module.id
      }
    });

    // Delete all activity progress for activities in this module and event
    // First get all activities for this module
    const activities = await prisma.activities.findMany({
      where: {
        moduleId: module.id
      },
      select: {
        id: true
      }
    });

    const activityIds = activities.map(activity => activity.id);

    if (activityIds.length > 0) {
      await prisma.event_activity_progress.deleteMany({
        where: {
          eventId: event.id,
          activityId: {
            in: activityIds
          }
        }
      });
    }

    res.status(200).json({
      success: true,
      message: 'Module progress reset successfully',
      data: {
        eventId: event.id,
        moduleId: module.id,
        resetActivities: activityIds.length
      }
    });
  }
});