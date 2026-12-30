import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, trainingPlanWhere, trainingPlanInclude } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { curriculumId, projectId, id } = req.query;
    const subOrganizationIds = subOrgIdsOf(req.orgContext);

    // Only plans of the organisation's own curriculums (and projects)
    const trainingPlans = await prisma.training_plans.findMany({
      where: trainingPlanWhere(subOrganizationIds, { id, curriculumId, projectId }),
      include: trainingPlanInclude(subOrganizationIds),
      orderBy: {
        createdAt: 'desc'
      }
    });

    // Return single plan if fetching by ID
    if (id !== undefined && id !== '') {
      if (trainingPlans.length === 0) {
        throw new NotFoundError('Training plan not found');
      }
      return res.status(200).json({
        success: true,
        data: trainingPlans[0]
      });
    }

    res.status(200).json({
      success: true,
      data: trainingPlans
    });
  }
});
