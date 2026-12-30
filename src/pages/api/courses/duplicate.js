import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const courseId = readId(req.body?.id, 'course');

    // The course must be the organisation's own (the copy stays in its sub-organisation)
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Fetch the original course with all related data
    const originalCourse = await prisma.courses.findUnique({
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

    if (!originalCourse) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }

    // The whole copy is made in one transaction: if any step fails, nothing
    // of it is left. A large course takes longer than the default limit.
    const duplicatedCourse = await prisma.$transaction(async (tx) => {
      // Create the duplicated course
      const duplicatedCourse = await tx.courses.create({
        data: {
          title: `${originalCourse.title} (Copy)`,
          summary: originalCourse.summary,
          language: originalCourse.language,
          deliveryMethod: originalCourse.deliveryMethod,
          goLiveDate: originalCourse.goLiveDate,
          maxParticipants: originalCourse.maxParticipants,
          deadline: originalCourse.deadline,
          level: originalCourse.level,
          accessRestrictions: originalCourse.accessRestrictions,
          certification: originalCourse.certification,
          tags: originalCourse.tags,
          CourseType: originalCourse.CourseType,
          courseCategory: originalCourse.courseCategory,
          courseStatus: originalCourse.courseStatus,
          targetAudience: originalCourse.targetAudience,
          isMandatoryToAllRole: originalCourse.isMandatoryToAllRole,
          backgroundImg: originalCourse.backgroundImg,
          resources: originalCourse.resources,
          syllabusId: originalCourse.syllabusId,
          JSONSyllabus: originalCourse.JSONSyllabus,
          rating: originalCourse.rating,
          code: originalCourse.code,
          version: originalCourse.version,
          published: false, // Set as draft for duplicated courses
          sub_organizationId: originalCourse.sub_organizationId,
          createdBy: originalCourse.createdBy
        }
      });

      // Original module id -> its copy's id, for the checklist items below
      const copiedModuleIds = new Map();
      const activityRows = [];

      // Duplicate modules and their activities
      if (originalCourse.modules.length > 0) {
        for (const module of originalCourse.modules) {
          const duplicatedModule = await tx.modules.create({
            data: {
              title: module.title,
              summary: module.summary,
              content: module.content,
              JSONContent: module.JSONContent,
              // Skip customDuration and duration to let them be calculated from activities
              moduleStatus: module.moduleStatus,
              backgroundImg: module.backgroundImg,
              moduleOrder: module.moduleOrder,
              published: module.published,
              courseId: duplicatedCourse.id
            }
          });
          copiedModuleIds.set(module.id, duplicatedModule.id);

          // Activities of this module, created together below
          for (const activity of module.activities) {
            activityRows.push({
              title: activity.title,
              summary: activity.summary,
              content: activity.content,
              duration: activity.duration,
              activityType: activity.activityType,
              activityCategory: activity.activityCategory,
              activityStatus: activity.activityStatus,
              backgroundImg: activity.backgroundImg,
              ActivityOrder: activity.ActivityOrder,
              published: activity.published,
              moduleId: duplicatedModule.id
            });
          }
        }
      }

      // All the copied modules' activities in one statement
      if (activityRows.length > 0) {
        await tx.activities.createMany({ data: activityRows });
      }

      // Duplicate course checklist items
      if (originalCourse.course_checklist_items.length > 0) {
        await tx.course_checklist_items.createMany({
          data: originalCourse.course_checklist_items.map(checklistItem => ({
            title: checklistItem.title,
            description: checklistItem.description,
            category: checklistItem.category,
            priority: checklistItem.priority,
            itemOrder: checklistItem.itemOrder,
            // The copy's own module; an item whose module is not one of the
            // original course's gets none
            moduleId: copiedModuleIds.get(checklistItem.moduleId) ?? null,
            courseId: duplicatedCourse.id,
            createdBy: checklistItem.createdBy
          }))
        });
      }

      return duplicatedCourse;
    }, { maxWait: 10000, timeout: 30000 });

    // Fetch the complete duplicated course for response
    const completeDuplicatedCourse = await prisma.courses.findUnique({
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
