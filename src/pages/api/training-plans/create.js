import prisma from "../../../lib/prisma";
import { LONG, STAYS, id, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import {
  subOrgIdsOf,
  requireCurriculum,
  requireProject,
  verifyPlanReferences,
  TRAINING_PLAN_RESULT_INCLUDE,
} from '../../../lib/learning/ownLearning';
import { PLAN_DAYS, planDaysCreate } from '../../../lib/learning/planDays.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        curriculumId: id('The curriculum\'s number'),
        projectId: optional(id('The project\'s number')),
        title: text('The title'),
        description: optional(text('The description', { max: LONG })),
        totalDays: optional(number('The number of days', { whole: true }), { empty: STAYS }),
        days: optional(PLAN_DAYS, { empty: [] }),
      },
    },
  },
  POST: async (req, res) => {
    const { curriculumId, projectId = null, title, description, totalDays, days = [] } = req.body;
    const subOrganizationIds = subOrgIdsOf(req.orgContext);

    // Curriculum, project and everything the days point to must be the organisation's own
    await requireCurriculum(prisma, subOrganizationIds, curriculumId);
    if (projectId) await requireProject(prisma, subOrganizationIds, projectId);
    await verifyPlanReferences(prisma, subOrganizationIds, days);

    // Check if training plan already exists for this curriculum and project
    const existingPlan = await prisma.training_plans.findFirst({
      where: { curriculumId, projectId }
    });

    if (existingPlan) {
      return res.status(400).json({
        message: 'A training plan already exists for this curriculum and project combination'
      });
    }

    // Create training plan with days and modules
    const trainingPlan = await prisma.training_plans.create({
      data: {
        curriculumId,
        projectId,
        title,
        description,
        totalDays: totalDays || undefined, // the database says 5
        status: 'draft',
        createdBy: req.orgContext.userId,
        days: { create: planDaysCreate(days) }
      },
      include: TRAINING_PLAN_RESULT_INCLUDE
    });

    res.status(201).json({
      success: true,
      data: trainingPlan,
      message: 'Training plan created successfully'
    });
  }
});
