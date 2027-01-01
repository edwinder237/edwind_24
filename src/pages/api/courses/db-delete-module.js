import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { recordRemoval } from '../../../lib/learning/courseChange.js';
import { VERSION_OF_COURSE, lockedVersion } from '../../../lib/utils/versionProtection';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { moduleId } = req.body;

    // The module must be in one of the organisation's own courses
    const module = await req.db.modules.findUnique({ where: { id: moduleId }, include: { course: { select: VERSION_OF_COURSE } } });
    if (!module) throw new NotFoundError('Module not found');

    const { course, ...existingModule } = module;
    const { courseId } = existingModule;
    const locked = await lockedVersion(req.db, courseId, course);
    if (locked) return res.status(403).json(locked);

    // Use a transaction to ensure all deletions succeed or fail together
    await req.db.$transaction(async (tx) => {
      // Delete module role assignments first
      await tx.module_participant_roles.deleteMany({
        where: { moduleId: moduleId },
      });

      // Delete activities
      await tx.activities.deleteMany({
        where: { moduleId: moduleId },
      });

      // Delete this course's checklist items related to this module. Items of
      // other courses (e.g. copies) pointing at it are kept; the database
      // clears their module when the module is deleted.
      await tx.course_checklist_items.deleteMany({
        where: { moduleId: moduleId, courseId },
      });

      // Finally delete the module itself
      await tx.modules.delete({
        where: { id: moduleId },
      });
    });

    const courseVersion = await recordRemoval(req, 'module', courseId, existingModule);

    res.status(200).json({
      success: true,
      message: 'Module and all related data deleted successfully',
      courseId,
      courseVersion,
    });
  }
});
