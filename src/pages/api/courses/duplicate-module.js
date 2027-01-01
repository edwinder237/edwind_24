import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { copyOfActivity, copyOfModule } from '../../../lib/learning/copies.js';
import { subOrgIdsOf, readId, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const moduleId = readId(req.body?.moduleId, 'module');

    // The module must be in one of the organisation's own courses (the copy stays in that course)
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    // First, fetch the original module with its activities
    const originalModule = await prisma.modules.findUnique({
      where: { id: moduleId },
      include: {
        activities: {
          orderBy: { ActivityOrder: 'asc' }
        }
      }
    });

    if (!originalModule) throw new NotFoundError('Module not found');

    // Get the current maximum module order for this course
    const maxOrderModule = await prisma.modules.findFirst({
      where: { courseId: originalModule.courseId },
      orderBy: { moduleOrder: 'desc' }
    });

    const newModuleOrder = (maxOrderModule?.moduleOrder || 0) + 1;

    // The copy with its activities, in one go: if one can't be made, none is
    const module = await prisma.modules.create({
      data: {
        ...copyOfModule(originalModule),
        title: `${originalModule.title} (Copy)`,
        courseId: originalModule.courseId,
        moduleOrder: newModuleOrder,
        activities: { create: originalModule.activities.map(copyOfActivity) }
      },
      include: { activities: { orderBy: { ActivityOrder: 'asc' } } }
    });

    res.status(200).json({ success: true, message: 'Module duplicated successfully', module });
  }
});
