import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireSupportActivity } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { id } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Support activity ID is required'
      });
    }

    // The support activity must be of one of the organisation's own curriculums
    const activityId = readId(id, 'support activity');
    const existingActivity = await requireSupportActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

    // Soft delete by setting isActive to false
    const deletedActivity = await prisma.supportActivities.update({
      where: {
        id: activityId
      },
      data: {
        isActive: false
      }
    });

    res.status(200).json({
      success: true,
      message: 'Support activity deleted successfully',
      supportActivity: deletedActivity
    });
  }
});