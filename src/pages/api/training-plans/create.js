import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import {
  subOrgIdsOf,
  readId,
  requireCurriculum,
  requireProject,
  readPlanDays,
  verifyPlanReferences,
  planDaysCreate,
  TRAINING_PLAN_RESULT_INCLUDE,
} from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { title, description, totalDays } = req.body || {};
    const subOrganizationIds = subOrgIdsOf(req.orgContext);

    // Curriculum, project and everything the days point to must be the organisation's own
    const curriculumId = readId(req.body?.curriculumId, 'curriculum');
    const projectId = req.body?.projectId ? readId(req.body.projectId, 'project') : null;
    const days = readPlanDays(req.body?.days);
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
        totalDays: totalDays || 5,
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
