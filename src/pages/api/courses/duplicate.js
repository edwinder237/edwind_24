import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError } from '../../../lib/errors/index.js';
import { id } from '../../../lib/api/accepts.js';
import { copyOfActivity, copyOfChecklistItem, copyOfCourse, copyOfModule } from '../../../lib/learning/copies.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { id: id('The course\'s number') } } },
  POST: async (req, res) => {
    const { id: courseId } = req.body;

    // The organisation's own course, with all its parts (the copy stays in its sub-organisation)
    const originalCourse = await req.db.courses.findUnique({
      where: { id: courseId },
      include: {
        modules: {
          include: {
            activities: true
          },
          orderBy: { moduleOrder: 'asc' }
        },
        course_checklist_items: true
      }
    });

    if (!originalCourse) throw new NotFoundError('Course not found');

    // The whole copy is made in one transaction: if any step fails, nothing
    // of it is left. A large course takes longer than the default limit.
    const duplicatedCourse = await req.db.$transaction(async (tx) => {
      // Create the duplicated course
      const duplicatedCourse = await tx.courses.create({
        data: {
          ...copyOfCourse(originalCourse),
          title: `${originalCourse.title} (Copy)`,
          published: false // Set as draft for duplicated courses
        }
      });

      // Its modules. Their duration is counted from their activities, whatever somebody once set by hand
      const { modules } = originalCourse;
      const copies = await tx.modules.createManyAndReturn({
        data: modules.map((module) => ({ ...copyOfModule(module), customDuration: null, duration: null, courseId: duplicatedCourse.id })),
        select: { id: true }
      });
      // Original module id -> its copy's id: they are numbered in the order they were given
      const numbers = copies.map(({ id }) => id).sort((a, b) => a - b);
      const copiedModuleIds = new Map(modules.map(({ id }, index) => [id, numbers[index]]));

      // All the copied modules' activities in one statement
      const activityRows = modules.flatMap(({ id, activities }) => activities.map((activity) => ({ ...copyOfActivity(activity), moduleId: copiedModuleIds.get(id) })));
      if (activityRows.length > 0) {
        await tx.activities.createMany({ data: activityRows });
      }

      // Duplicate course checklist items
      if (originalCourse.course_checklist_items.length > 0) {
        await tx.course_checklist_items.createMany({
          data: originalCourse.course_checklist_items.map(checklistItem => ({
            ...copyOfChecklistItem(checklistItem),
            // The copy's own module; an item whose module is not one of the
            // original course's gets none
            moduleId: copiedModuleIds.get(checklistItem.moduleId) ?? null,
            courseId: duplicatedCourse.id
          }))
        });
      }

      return duplicatedCourse;
    }, { maxWait: 10000, timeout: 30000 });

    // Fetch the complete duplicated course for response
    const completeDuplicatedCourse = await req.db.courses.findUnique({
      where: { id: duplicatedCourse.id },
      include: {
        modules: {
          include: {
            activities: true
          }
        },
        course_checklist_items: true
      }
    });

    // Format the response similar to fetchCourses
    const formattedCourse = {
      ...completeDuplicatedCourse,
      moduleCount: completeDuplicatedCourse.modules.length,
      activityCount: completeDuplicatedCourse.modules.reduce((total, module) => total + module.activities.length, 0),
      checklistCount: completeDuplicatedCourse.course_checklist_items.length
    };

    res.status(200).json({
      success: true,
      message: 'Course duplicated successfully',
      course: formattedCourse
    });
  }
});
