import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireTrainingPlan } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const id = readId(req.query.id, 'training plan');

    // The plan must be the organisation's own
    await requireTrainingPlan(prisma, subOrgIdsOf(req.orgContext), id);

    // Delete training plan (cascades to days and modules due to onDelete: Cascade)
    await prisma.training_plans.delete({
      where: { id }
    });

    res.status(200).json({
      success: true,
      message: 'Training plan deleted successfully'
    });
  }
});
