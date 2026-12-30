import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireCourse, subOrgIdsOf, readId } from '../../../lib/learning/ownLearning.js';

export default createHandler({ scope: 'org', GET: async (req, res) => {
  const { courseId, includeInactive } = req.query;

    if (!courseId) {
      return res.status(400).json({
        success: false,
        message: 'Course ID is required'
      });
    }

    // The course must be one of the caller's organization
    const subOrganizationIds = subOrgIdsOf(req.orgContext);
    const course = await requireCourse(prisma, subOrganizationIds, readId(courseId, 'course'));

    // Scores are counted only for enrolments in the caller's own projects
    const ownScores = { participant: { project: { sub_organizationId: { in: subOrganizationIds } } } };

    // Build where clause
    const whereClause = {
      courseId: course.id
    };

    // Only show active assessments unless explicitly requested
    if (includeInactive !== 'true') {
      whereClause.isActive = true;
    }

    // Fetch assessments
    const assessments = await prisma.course_assessments.findMany({
      where: whereClause,
      include: {
        course: {
          select: {
            id: true,
            title: true,
            cuid: true
          }
        },
        participant_scores: {
          where: ownScores,
          select: {
            id: true,
            participantId: true,
            attemptNumber: true,
            scorePercentage: true,
            passed: true,
            isCurrent: true
          }
        },
        _count: {
          select: {
            participant_scores: { where: ownScores },
            curriculum_overrides: { where: { curriculum: { sub_organizationId: { in: subOrganizationIds } } } },
            project_overrides: { where: { project: { sub_organizationId: { in: subOrganizationIds } } } }
          }
        }
      },
      orderBy: [
        { assessmentOrder: 'asc' },
        { createdAt: 'asc' }
      ]
    });

    // Calculate statistics for each assessment
    const assessmentsWithStats = assessments.map(assessment => {
      const currentScores = assessment.participant_scores.filter(s => s.isCurrent);
      const passedCount = currentScores.filter(s => s.passed).length;
      const failedCount = currentScores.filter(s => s.passed === false).length;
      const totalParticipants = currentScores.length;

      return {
        ...assessment,
        statistics: {
          totalParticipants,
          passedCount,
          failedCount,
          passRate: totalParticipants > 0 ? ((passedCount / totalParticipants) * 100).toFixed(1) : 0,
          totalAttempts: assessment.participant_scores.length,
          averageAttempts: totalParticipants > 0
            ? (assessment.participant_scores.length / totalParticipants).toFixed(1)
            : 0
        }
      };
    });

    res.status(200).json({
      success: true,
      assessments: withoutRecorderIds(assessmentsWithStats),
      count: assessments.length
    });
}
});
