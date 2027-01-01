import prisma from "../../../lib/prisma";
import { STAYS, id as idKind, optional } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, trainingPlanWhere, trainingPlanInclude } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    GET: {
      // Sent empty is the same as not sent
      query: {
        id: optional(idKind('The training plan\'s number'), { empty: STAYS }),
        curriculumId: optional(idKind('The curriculum\'s number'), { empty: STAYS }),
        projectId: optional(idKind('The project\'s number'), { empty: STAYS }),
      },
    },
  },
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
    if (id !== undefined) {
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
