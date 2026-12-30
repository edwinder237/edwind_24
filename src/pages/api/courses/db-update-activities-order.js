import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, readIdList, requireModule, requireModuleActivities } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { newActivitiesOrder, moduleId } = req.body || {};

    if (!Array.isArray(newActivitiesOrder)) {
      throw new ValidationError('Activities array is required');
    }

    // The module must be the organisation's own, and every activity one of its
    const parsedModuleId = readId(moduleId, 'module');
    await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);
    const activityIds = readIdList(newActivitiesOrder.map((activity) => activity?.id), 'activity');
    if (activityIds.length !== newActivitiesOrder.length) {
      throw new ValidationError('Each activity may appear only once');
    }
    await requireModuleActivities(prisma, parsedModuleId, activityIds);

    // All together
    await prisma.$transaction(
      activityIds.map((activityId, index) =>
        prisma.activities.update({
          where: { id: activityId },
          data: { ActivityOrder: index },
        })
      )
    );

    res.status(200).json("Activities updated and saved to database");
  }
});
