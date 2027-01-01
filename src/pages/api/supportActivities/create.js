import prisma from "../../../lib/prisma";
import { LONG, id, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        title: text('The title'),
        description: optional(text('The description', { max: LONG })),
        activityType: optional(text('The kind of activity')),
        duration: optional(number('The duration', { whole: true })),
        curriculumId: id('The curriculum\'s number'),
      },
    },
  },
  POST: async (req, res) => {
    const {
      title,
      description,
      activityType,
      duration,
      curriculumId
    } = req.body;

    // The curriculum must be the organisation's own
    await requireCurriculum(req.db, curriculumId);

    const supportActivity = await prisma.supportActivities.create({
      data: {
        title,
        description,
        activityType: activityType || 'General',
        duration: duration || null,
        curriculumId,
        createdBy: req.orgContext.userId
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

    res.status(201).json({
      success: true,
      message: 'Support activity created successfully',
      supportActivity
    });
  }
});
