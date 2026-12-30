import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { toId } from '../../../lib/calendar/eventLinks.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { courseId } = req.query;

    if (!courseId) {
      return res.status(400).json({
        success: false,
        message: 'Course ID is required'
      });
    }

    const parsedCourseId = toId(courseId);

    if (parsedCourseId === null) {
      return res.status(400).json({
        success: false,
        message: 'Invalid course ID'
      });
    }

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);

    // Fetch modules with activities for the given course
    const modules = await prisma.modules.findMany({
      where: { courseId: parsedCourseId },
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
