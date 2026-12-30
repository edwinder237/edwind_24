import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { requireCurriculum, subOrgIdsOf, readId } from '../../../lib/learning/ownLearning.js';

export default createHandler({ scope: 'org', GET: async (req, res) => {
  const { curriculumId } = req.query;

    if (!curriculumId) {
      return res.status(400).json({
        success: false,
        message: 'Curriculum ID is required'
      });
    }

    // The curriculum must be one of the caller's organization.
    // Its courses are listed only where they are the caller's too: an assessment belongs to its course.
    const subOrganizationIds = subOrgIdsOf(req.orgContext);
    const ownCurriculum = await requireCurriculum(prisma, subOrganizationIds, readId(curriculumId, 'curriculum'));
    const curriculum = await prisma.curriculums.findUnique({
      where: { id: ownCurriculum.id },
      include: {
        curriculum_courses: {
          where: { course: { sub_organizationId: { in: subOrganizationIds } } },
          include: {
            course: {
              select: {
                id: true,
                title: true,
                cuid: true
              }
            }
          }
        }
      }
    });

    if (!curriculum) {
      return res.status(404).json({
        success: false,
        message: 'Curriculum not found'
      });
    }

    // Get all course IDs from the curriculum
    const courseIds = curriculum.curriculum_courses.map(cc => cc.courseId);

    if (courseIds.length === 0) {
      return res.status(200).json({
        success: true,
        assessmentsByCourse: [],
        totalAssessments: 0
      });
    }

    // Fetch all assessments for these courses
    const assessments = await prisma.course_assessments.findMany({
      where: {
        courseId: {
          in: courseIds
        }
      },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            cuid: true
          }
        },
        curriculum_overrides: {
          where: {
            curriculumId: ownCurriculum.id
          }
        }
      },
      orderBy: [
        { courseId: 'asc' },
        { assessmentOrder: 'asc' },
        { createdAt: 'asc' }
      ]
    });

    // Group assessments by course and add override status
    const assessmentsByCourse = {};

    curriculum.curriculum_courses.forEach(cc => {
      assessmentsByCourse[cc.courseId] = {
        courseId: cc.courseId,
        courseTitle: cc.course.title,
        courseCuid: cc.course.cuid,
        assessments: []
      };
    });

    assessments.forEach(assessment => {
      const override = assessment.curriculum_overrides.length > 0
        ? assessment.curriculum_overrides[0]
        : null;

      const assessmentData = {
        id: assessment.id,
        title: assessment.title,
        description: assessment.description,
        maxScore: assessment.maxScore,
        passingScore: assessment.passingScore,
        baseIsActive: assessment.isActive,
        allowRetakes: assessment.allowRetakes,
        maxAttempts: assessment.maxAttempts,
        scoreStrategy: assessment.scoreStrategy,
        assessmentOrder: assessment.assessmentOrder,
        // Override information
        hasOverride: override !== null,
        overrideIsActive: override ? override.isActive : null,
        overrideId: override ? override.id : null,
        overrideCreatedAt: override ? override.createdAt : null,
        overrideUpdatedAt: override ? override.updatedAt : null,
        // Effective status (override takes precedence)
        effectiveIsActive: override !== null ? override.isActive : assessment.isActive,
        overrideStatus: override === null ? 'none' : (override.isActive ? 'enabled' : 'disabled')
      };

      if (assessmentsByCourse[assessment.courseId]) {
        assessmentsByCourse[assessment.courseId].assessments.push(assessmentData);
      }
    });

    // Convert to array and sort by course title
    const assessmentsByCourseArray = Object.values(assessmentsByCourse).sort((a, b) =>
      a.courseTitle.localeCompare(b.courseTitle)
    );

    res.status(200).json({
      success: true,
      curriculumId: ownCurriculum.id,
      curriculumTitle: curriculum.title,
      assessmentsByCourse: assessmentsByCourseArray,
      totalAssessments: assessments.length,
      totalCourses: courseIds.length
    });
}
});
