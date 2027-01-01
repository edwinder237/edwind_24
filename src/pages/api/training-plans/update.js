import { LONG, STAYS, id as idKind, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import {
  requireTrainingPlan,
  verifyPlanReferences,
  TRAINING_PLAN_RESULT_INCLUDE,
} from '../../../lib/learning/ownLearning';
import { PLAN_DAYS, savePlanDays } from '../../../lib/learning/planDays.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: idKind('The training plan\'s number'),
        title: optional(text('The title'), { empty: STAYS }),
        description: optional(text('The description', { max: LONG })),
        totalDays: optional(number('The number of days', { whole: true }), { empty: STAYS }),
        status: optional(text('The status'), { empty: STAYS }),
        days: optional(PLAN_DAYS),
      },
    },
  },
  PUT: async (req, res) => {
    const { id, title, description, totalDays, status, days } = req.body; // without days: they stay

    // Check first: the plan and everything the days point to must be the organisation's own
    await requireTrainingPlan(req.db, id);
    if (days) await verifyPlanReferences(req.db, days);

    // Then replace the days and update the plan in one transaction
    const trainingPlan = await req.db.$transaction(async (db) => {
      if (days) {
        await db.training_plan_days.deleteMany({ where: { trainingPlanId: id } });
        await savePlanDays(db, id, days);
      }

      return db.training_plans.update({
        where: { id },
        data: {
          title,
          description,
          totalDays,
          status,
          updatedBy: req.orgContext.userId,
          updatedAt: new Date()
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
