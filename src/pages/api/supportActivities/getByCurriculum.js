import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { curriculumId } = req.body || {};

    if (!curriculumId) {
      return res.status(400).json({
        success: false,
        message: 'Curriculum ID is required'
      });
    }

    // The curriculum must be the organisation's own
    const parsedCurriculumId = readId(curriculumId, 'curriculum');
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), parsedCurriculumId);

    const supportActivities = await prisma.supportActivities.findMany({
      where: {
        curriculumId: parsedCurriculumId,
        isActive: true
      },
      include: {
        curriculum: {
          select: {
            id: true,
            title: true
          }
        }
      },
      orderBy: [
        { activityType: 'asc' },
        { title: 'asc' }
      ]
    });

    res.status(200).json({
      success: true,
      supportActivities
    });
  }
});