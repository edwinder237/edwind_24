import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { id } from '../../../lib/api/accepts.js';
import { copyOfActivity, copyOfModule } from '../../../lib/learning/copies.js';
import { placeAtTheEnd } from '../../../lib/learning/places.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { moduleId } = req.body;

    // A module of one of the organisation's own courses, with its activities (the copy stays in that course)
    const originalModule = await req.db.modules.findUnique({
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
    const module = await req.db.$transaction(async (tx) => {
      const copy = await tx.modules.create({
        data: {
          ...copyOfModule(originalModule),
          title: `${originalModule.title} (Copy)`,
          courseId,
          moduleOrder: await placeAtTheEnd(tx.modules, 'moduleOrder', { courseId })
        }
      });
      await tx.activities.createMany({ data: originalModule.activities.map((activity) => ({ ...copyOfActivity(activity), moduleId: copy.id })) });
      return { ...copy, activities: await tx.activities.findMany({ where: { moduleId: copy.id }, orderBy: { ActivityOrder: 'asc' } }) };
    });

    res.status(200).json({ success: true, message: 'Module duplicated successfully', module });
  }
});
