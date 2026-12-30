import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireEnrollee, requireAssessment } from '../../../lib/api/orgGuards.js';

export default createHandler({ scope: 'org', GET: async (req, res) => {
  const { assessmentId, participantId } = req.query;

    if (!assessmentId || !participantId) {
      return res.status(400).json({
        success: false,
        message: 'Assessment ID and Participant ID are required'
      });
    }

    // The enrolment must be in a project of the caller's organization
    const participant = await requireEnrollee(req, participantId, {
      include: {
        participant: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true
          }
        },
        project: {
          select: {
            id: true,
            title: true,
            cuid: true
          }
        }
      }
    });

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, assessmentId, {
      include: {
        course: {
          select: {
            id: true,
            title: true,
            cuid: true
          }
        }
      }
    });

    // Get all attempts for this participant
    const attempts = await prisma.participant_assessment_scores.findMany({
      where: {
        courseAssessmentId: assessment.id,
        participantId: participant.id
      },
      include: {
        instructor: {
          select: {
            id: true,
            firstName: true,
            lastName: true
          }
        }
      },
      orderBy: { attemptNumber: 'asc' }
    });

    if (attempts.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No attempts found for this participant and assessment'
      });
    }

    // Calculate statistics
    const scorePercentages = attempts.map(a => a.scorePercentage);
    const passedAttempts = attempts.filter(a => a.passed === true);
    const failedAttempts = attempts.filter(a => a.passed === false);
    const overriddenAttempts = attempts.filter(a => a.isOverridden);

    const statistics = {
      totalAttempts: attempts.length,
      passedAttempts: passedAttempts.length,
      failedAttempts: failedAttempts.length,
      overriddenAttempts: overriddenAttempts.length,
      bestScore: Math.max(...scorePercentages),
      worstScore: Math.min(...scorePercentages),
      averageScore: (scorePercentages.reduce((sum, score) => sum + score, 0) / attempts.length).toFixed(2),
      improvement: attempts.length > 1
        ? (attempts[attempts.length - 1].scorePercentage - attempts[0].scorePercentage).toFixed(2)
        : 0,
      currentAttempt: attempts.find(a => a.isCurrent),
      canRetake: assessment.allowRetakes &&
        (!assessment.maxAttempts || attempts.length < assessment.maxAttempts),
      remainingAttempts: assessment.maxAttempts
        ? Math.max(0, assessment.maxAttempts - attempts.length)
        : 'unlimited'
    };

    res.status(200).json({
      success: true,
      assessment: withoutRecorderIds(assessment),
      participant: withoutRecorderIds(participant),
      attempts: withoutRecorderIds(attempts),
      statistics: withoutRecorderIds(statistics)
    });
}
});
