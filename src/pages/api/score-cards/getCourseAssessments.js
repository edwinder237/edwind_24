import { id, optional, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireCourse } from '../../../lib/learning/ownLearning.js';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { courseId: id('The course\'s number'), includeInactive: optional(yesNo('Whether the inactive ones are asked too')) } } },
  GET: async (req, res) => {
    const { courseId, includeInactive } = req.query;

    // The course must be one of the caller's organization
    const course = await requireCourse(req.db, courseId);

    // Build where clause
    const whereClause = {
      courseId: course.id
    };

    // Only show active assessments unless explicitly requested
    if (!includeInactive) {
      whereClause.isActive = true;
    }

    // Fetch assessments
    const assessments = await req.db.course_assessments.findMany({
      where: whereClause,
      include: {
        course: {
          select: {
            id: true,
            title: true,
            cuid: true
          }
        },
        _count: {
          // Not the scores: Prisma would count those of every assessment there is
          select: {
            curriculum_overrides: true,
            project_overrides: true
          }
        }
      },
      orderBy: [
        { assessmentOrder: 'asc' },
        { createdAt: 'asc' }
      ]
    });

    // The scores of each assessment, counted by the database. Nobody's own result is a part of the answer
    const counted = assessments.length === 0 ? [] : await req.db.participant_assessment_scores.groupBy({
      by: ['courseAssessmentId', 'isCurrent', 'passed'],
      where: { courseAssessmentId: { in: assessments.map(({ id }) => id) } },
      _count: { _all: true }
    });

    const assessmentsWithStats = assessments.map((assessment) => {
      const ofThis = counted.filter(({ courseAssessmentId }) => courseAssessmentId === assessment.id);
      const count = (isMeant) => ofThis.filter(isMeant).reduce((sum, { _count }) => sum + _count._all, 0);
      const totalAttempts = count(() => true);
      const totalParticipants = count(({ isCurrent }) => isCurrent);
      const passedCount = count(({ isCurrent, passed }) => isCurrent && passed);
      const failedCount = count(({ isCurrent, passed }) => isCurrent && passed === false);

      return {
        ...assessment,
        _count: { ...assessment._count, participant_scores: totalAttempts },
        statistics: {
          totalParticipants,
          passedCount,
          failedCount,
          passRate: totalParticipants > 0 ? ((passedCount / totalParticipants) * 100).toFixed(1) : 0,
          totalAttempts,
          averageAttempts: totalParticipants > 0
            ? (totalAttempts / totalParticipants).toFixed(1)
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
