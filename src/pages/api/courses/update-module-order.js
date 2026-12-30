import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, readIdList, requireCourse, requireCourseModules } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { modules, courseId } = req.body || {};

    if (!modules || !Array.isArray(modules)) {
      return res.status(400).json({ message: 'Modules array is required' });
    }

    if (!courseId) {
      return res.status(400).json({ message: 'Course ID is required' });
    }

    // The course must be the organisation's own, and every module one of its
    const parsedCourseId = readId(courseId, 'course');
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), parsedCourseId);
    const moduleIds = readIdList(modules.map((module) => module?.id), 'module');
    if (moduleIds.length !== modules.length) {
      return res.status(400).json({ message: 'Each module may appear only once' });
    }
    await requireCourseModules(prisma, parsedCourseId, moduleIds);

    // Update each module's order in the database, together
    await prisma.$transaction(
      moduleIds.map((moduleId, index) =>
        prisma.modules.update({
          where: { id: moduleId },
          data: { moduleOrder: index }
        })
      )
    );

    // Fetch the updated modules to return
    const updatedModules = await prisma.modules.findMany({
      where: { courseId: parsedCourseId },
      orderBy: { moduleOrder: 'asc' },
      include: {
        activities: {
          orderBy: { ActivityOrder: 'asc' }
        }
      }
    });

    return res.status(200).json({
      message: 'Module order updated successfully',
      modules: updatedModules
    });
  }
});
