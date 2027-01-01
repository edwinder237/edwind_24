import prisma from "../../../lib/prisma";
import { LONG, STAYS, id, number, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf } from '../../../lib/learning/ownLearning';
import { requireSupportActivity } from '../../../lib/learning/ownLists';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: id('The support activity\'s number'),
        title: optional(text('The title'), { empty: STAYS }),
        description: optional(text('The description', { max: LONG })),
        activityType: optional(text('The kind of activity'), { empty: STAYS }),
        duration: optional(number('The duration', { whole: true })),
        isActive: optional(yesNo('Active'), { empty: STAYS }),
      },
    },
  },
  PUT: async (req, res) => {
    const {
      id: activityId,
      title,
      description,
      activityType,
      duration,
      isActive
    } = req.body;

    // The support activity must be of one of the organisation's own curriculums
    await requireSupportActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

    const updatedActivity = await prisma.supportActivities.update({
      where: {
        id: activityId
      },
      data: {
        title,
        description,
        activityType,
        duration: duration === 0 ? null : duration,
        isActive,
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
