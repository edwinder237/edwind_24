import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import {
  subOrgIdsOf,
  readId,
  requireTrainingPlan,
  readPlanDays,
  verifyPlanReferences,
  planDaysCreate,
  TRAINING_PLAN_RESULT_INCLUDE,
} from '../../../lib/learning/ownLearning';
import { neededToSave } from '../../../lib/api/partialUpdate.js';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { title, description, totalDays, status } = req.body || {};
    const subOrganizationIds = subOrgIdsOf(req.orgContext);

    // Check first: the plan and everything the days point to must be the organisation's own
    const id = readId(req.body?.id, 'training plan');
    const days = req.body?.days === undefined ? null : readPlanDays(req.body.days); // not sent: they stay
    await requireTrainingPlan(prisma, subOrganizationIds, id);
    if (days) await verifyPlanReferences(prisma, subOrganizationIds, days);

    // Then replace the days and update the plan in one transaction
    const trainingPlan = await prisma.$transaction(async (tx) => {
      if (days) {
        await tx.training_plan_days.deleteMany({
          where: { trainingPlanId: id }
        });
      }

      return tx.training_plans.update({
        where: { id },
        data: {
          title,
          description,
          totalDays: neededToSave(totalDays),
          status: neededToSave(status),
          updatedBy: req.orgContext.userId,
          updatedAt: new Date(),
          ...(days && { days: { create: planDaysCreate(days) } })
        },
        include: TRAINING_PLAN_RESULT_INCLUDE
      });
    });

    res.status(200).json({
      success: true,
      data: trainingPlan,
      message: 'Training plan updated successfully'
    });
  }
});
