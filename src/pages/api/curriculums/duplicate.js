/**
 * ============================================
 * POST /api/curriculums/duplicate
 * ============================================
 *
 * Duplicates a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization and
 * assigns the copy to the same sub-organization.
 */

import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { copyOfSupportActivity } from '../../../lib/learning/copies.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { id: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { id: curriculumId } = req.body;

    // Fetch the original curriculum with all related data (with org scoping)
    const originalCurriculum = await req.db.curriculums.findUnique({
      where: { id: curriculumId },
      include: {
        curriculum_courses: { include: { course: { select: { id: true } } } }, // asked for with the course: only links to own ones
        supportActivities: true,
        _count: { select: { curriculum_courses: true } }
      }
    });

    if (!originalCurriculum) {
      throw new NotFoundError('Curriculum not found');
    }

    // The copy links the organization's own courses
    const leftOut = originalCurriculum._count.curriculum_courses - originalCurriculum.curriculum_courses.length;

    // With its courses and support activities, in one go: if one can't be made, none is
    const curriculumIdOfCopy = await req.db.$transaction(async (db) => {
      const { id: copyId } = await db.curriculums.create({
        data: {
          title: `${originalCurriculum.title} (Copy)`,
          description: originalCurriculum.description,
          sub_organizationId: originalCurriculum.sub_organizationId // Keep same sub-org
        },
        select: { id: true }
      });
      if (originalCurriculum.curriculum_courses.length > 0) {
        await db.curriculum_courses.createMany({ data: originalCurriculum.curriculum_courses.map(({ courseId }) => ({ curriculumId: copyId, courseId })) });
      }
      if (originalCurriculum.supportActivities.length > 0) {
        await db.supportActivities.createMany({
          data: originalCurriculum.supportActivities.map((activity) => ({ ...copyOfSupportActivity(activity), curriculumId: copyId, createdBy: orgContext.userId }))
        });
      }
      return copyId;
    });

    // Fetch the complete duplicated curriculum for response
    const completeDuplicatedCurriculum = await req.db.curriculums.findUnique({
      where: { id: curriculumIdOfCopy },
      include: {
        curriculum_courses: {
          include: {
            course: true
          }
        },
        supportActivities: true,
        _count: {
          select: {
            curriculum_courses: true,
            supportActivities: true,
            project_curriculums: true
          }
        }
      }
    });

    // Format the response similar to fetchCurriculums
    const formattedCurriculum = {
      ...completeDuplicatedCurriculum,
      courseCount: completeDuplicatedCurriculum._count.curriculum_courses,
      supportActivitiesCount: completeDuplicatedCurriculum._count.supportActivities,
      projectCount: completeDuplicatedCurriculum._count.project_curriculums
    };

    res.status(200).json({
      success: true,
      message: leftOut > 0
        ? 'Curriculum duplicated successfully. Some courses were left out.'
        : 'Curriculum duplicated successfully',
      curriculum: formattedCurriculum
    });
  }
});
