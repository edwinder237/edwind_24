import prisma from '../../../lib/prisma';
import { id, optional, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireCourse, subOrgIdsOf } from '../../../lib/learning/ownLearning.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { courseId: id('The course\'s number'), includeInactive: optional(yesNo('Whether the inactive ones are asked too')) } } },
  GET: async (req, res) => {
    const { courseId, includeInactive } = req.query;

    // The course must be one of the caller's organization
    const subOrganizationIds = subOrgIdsOf(req.orgContext);
    const course = await requireCourse(prisma, subOrganizationIds, courseId);

    // Scores are counted only for enrolments in the caller's own projects
    const ownScores = { participant: { project: { sub_organizationId: { in: subOrganizationIds } } } };

    // Build where clause
    const whereClause = {
      courseId: course.id
    };

    // Only show active assessments unless explicitly requested
    if (!includeInactive) {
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

    // The counts of each assessment. Each person's own result isn't a part of the answer
    const assessmentsWithStats = assessments.map(({ participant_scores: scores, ...assessment }) => {
      const currentScores = scores.filter(s => s.isCurrent);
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
          totalAttempts: scores.length,
          averageAttempts: totalParticipants > 0
            ? (scores.length / totalParticipants).toFixed(1)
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
