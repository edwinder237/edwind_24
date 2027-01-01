import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { requireSupportActivity } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { body: { id: id('The support activity\'s number') } } },
  DELETE: async (req, res) => {
    const { id: activityId } = req.body;

    // The support activity must be of one of the organisation's own curriculums
    await requireSupportActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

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
