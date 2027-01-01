import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { id, listOf, recordOf } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, requireCourse, requireCourseModules } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        courseId: id('The course\'s number'),
        // The screen sends the modules whole; the order needs only which ones they are
        modules: listOf('The list of modules', recordOf('a module', { id: id('its number') })),
      },
    },
  },
  POST: async (req, res) => {
    const { courseId, modules } = req.body;
    const moduleIds = modules.map((module) => module.id);

    // The course must be the organisation's own, and every module one of its
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);
    if (new Set(moduleIds).size !== moduleIds.length) throw new ValidationError('Each module may appear only once');
    await requireCourseModules(prisma, courseId, moduleIds);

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
      where: { courseId },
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
