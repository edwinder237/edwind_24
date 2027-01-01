import { createHandler } from '../../../lib/api/createHandler';
import { readId, requireTrainingPlan } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const id = readId(req.query.id, 'training plan');

    // The plan must be the organisation's own
    await requireTrainingPlan(req.db, id);

    // Delete training plan (cascades to days and modules due to onDelete: Cascade)
    await req.db.training_plans.delete({
      where: { id }
    });

    res.status(200).json({
      success: true,
      message: 'Training plan deleted successfully'
    });
  }
});
