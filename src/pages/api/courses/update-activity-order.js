import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, readIdList, requireModule, requireModuleActivities } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { activities, moduleId } = req.body || {};

    if (!activities || !Array.isArray(activities)) {
      return res.status(400).json({ message: 'Activities array is required' });
    }

    if (!moduleId) {
      return res.status(400).json({ message: 'Module ID is required' });
    }

    // The module must be the organisation's own, and every activity one of its
    const parsedModuleId = readId(moduleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);
    const activityIds = readIdList(activities.map((activity) => activity?.id), 'activity');
    if (activityIds.length !== activities.length) {
      return res.status(400).json({ message: 'Each activity may appear only once' });
    }
    await requireModuleActivities(prisma, parsedModuleId, activityIds);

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
      where: { moduleId: parsedModuleId },
      orderBy: { ActivityOrder: 'asc' }
    });

    return res.status(200).json({
      message: 'Activity order updated successfully',
      activities: updatedActivities
    });
  }
});
