import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const {
      title,
      description,
      activityType,
      duration,
      curriculumId
    } = req.body || {};

    if (!title || !curriculumId) {
      return res.status(400).json({
        success: false,
        message: 'Title and curriculum ID are required'
      });
    }

    // The curriculum must be the organisation's own
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), parsedCurriculumId);

    const supportActivity = await prisma.supportActivities.create({
      data: {
        title,
        description,
        activityType: activityType || 'General',
        duration: duration ? parseInt(duration) : null,
        curriculumId: parsedCurriculumId,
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