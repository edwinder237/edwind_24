import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf, recordOf } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, requireModule, requireModuleActivities } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        moduleId: id('The module\'s number'),
        // The screen sends the activities whole; the order needs only which ones they are
        activities: listOf('The list of activities', recordOf('an activity', { id: id('its number') })),
      },
    },
  },
  POST: async (req, res) => {
    const { moduleId, activities } = req.body;
    const activityIds = activities.map((activity) => activity.id);

    // The module must be the organisation's own, and every activity one of its
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);
    if (new Set(activityIds).size !== activityIds.length) throw new ValidationError('Each activity may appear only once');
    await requireModuleActivities(prisma, moduleId, activityIds);

    // Update each activity's order in the database, together
    await prisma.$transaction(
      activityIds.map((activityId, index) =>
        prisma.activities.update({
          where: { id: activityId },
          data: { ActivityOrder: index }
        })
      )
    );

    // Fetch the updated activities to return
    const updatedActivities = await prisma.activities.findMany({
      where: { moduleId },
      orderBy: { ActivityOrder: 'asc' }
    });

    return res.status(200).json({
      message: 'Activity order updated successfully',
      activities: updatedActivities
    });
  }
});
