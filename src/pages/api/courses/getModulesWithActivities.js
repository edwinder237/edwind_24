import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { courseId: id('The course\'s number') } } },
  GET: async (req, res) => {
    const { courseId } = req.query;

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Fetch modules with activities for the given course
    const modules = await prisma.modules.findMany({
      where: { courseId },
      orderBy: { moduleOrder: 'asc' },
      include: {
        activities: {
          orderBy: { ActivityOrder: 'asc' }
        }
      }
    });

    res.status(200).json({
      success: true,
      modules: modules
    });
  }
});
