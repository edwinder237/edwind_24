import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { id } from '../../../lib/api/accepts.js';
import { copyOfActivity, copyOfModule } from '../../../lib/learning/copies.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { moduleId } = req.body;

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

    const { courseId } = originalModule;

    // The copy with its activities, at the end of the course, in one go: if one can't be made, nothing changes
    const module = await prisma.$transaction(async (tx) => {
      const others = await tx.modules.findMany({
        where: { courseId },
        orderBy: [{ moduleOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, moduleOrder: true }
      });
      let last = 0;
      for (const other of others) {
        last = other.moduleOrder ?? last + 1;
        // Those without a place are shown behind the others, and the copy comes behind them: they get theirs now
        if (other.moduleOrder === null) await tx.modules.update({ where: { id: other.id }, data: { moduleOrder: last } });
      }
      return tx.modules.create({
        data: {
          ...copyOfModule(originalModule),
          title: `${originalModule.title} (Copy)`,
          courseId,
          moduleOrder: last + 1,
          activities: { create: originalModule.activities.map(copyOfActivity) }
        },
        include: { activities: { orderBy: { ActivityOrder: 'asc' } } }
      });
    });

    res.status(200).json({ success: true, message: 'Module duplicated successfully', module });
  }
});
