/**
 * ============================================
 * POST /api/curriculums/duplicate
 * ============================================
 *
 * Duplicates a curriculum with org scoping verification.
 * Verifies curriculum belongs to user's organization and
 * assigns the copy to the same sub-organization.
 */

import prisma from "../../../lib/prisma";
import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { contentOfCurriculum } from '../../../lib/learning/copies.js';
import { scopedFindUnique, scopedCreate } from '../../../lib/prisma/scopedQueries.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { NotFoundError } from '../../../lib/errors/index.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { id: id('The curriculum\'s number') } } },
  POST: async (req, res) => {
    const { orgContext } = req;
    const { id: curriculumId } = req.body;

    // Fetch the original curriculum with all related data (with org scoping)
    const originalCurriculum = await scopedFindUnique(orgContext, 'curriculums', {
      where: { id: curriculumId },
      include: {
        curriculum_courses: {
          where: { course: { sub_organizationId: { in: readSubOrganizationIds(orgContext) } } }
        },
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
    const duplicatedCurriculum = await scopedCreate(orgContext, 'curriculums', {
      title: `${originalCurriculum.title} (Copy)`,
      description: originalCurriculum.description,
      sub_organizationId: originalCurriculum.sub_organizationId, // Keep same sub-org
    }, { madeTogether: contentOfCurriculum(originalCurriculum, orgContext.userId) });

    // Fetch the complete duplicated curriculum for response
    const completeDuplicatedCurriculum = await prisma.curriculums.findUnique({
      where: { id: duplicatedCurriculum.id },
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
