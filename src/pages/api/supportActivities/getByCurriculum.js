import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, requireCurriculum } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { curriculumId: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { curriculumId } = req.body;

    // The curriculum must be the organisation's own
    await requireCurriculum(prisma, subOrgIdsOf(req.orgContext), curriculumId);

    const supportActivities = await prisma.supportActivities.findMany({
      where: {
        curriculumId,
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
