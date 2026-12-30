import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId } from '../../../lib/learning/ownLearning';
import { requireSupportActivity } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const {
      id,
      title,
      description,
      activityType,
      duration,
      isActive
    } = req.body || {};

    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Support activity ID is required'
      });
    }

    // The support activity must be of one of the organisation's own curriculums
    const activityId = readId(id, 'support activity');
    const existingActivity = await requireSupportActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

    const updatedActivity = await prisma.supportActivities.update({
      where: {
        id: activityId
      },
      data: {
        title: title || existingActivity.title,
        description: description !== undefined ? description : existingActivity.description,
        activityType: activityType || existingActivity.activityType,
        duration: duration !== undefined ? (duration ? parseInt(duration) : null) : existingActivity.duration,
        isActive: isActive !== undefined ? isActive : existingActivity.isActive,
        updatedBy: req.orgContext.userId
      },
      include: {
        curriculum: {
          select: {
            id: true,
            title: true
          }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: 'Support activity updated successfully',
      supportActivity: updatedActivity
    });
  }
});