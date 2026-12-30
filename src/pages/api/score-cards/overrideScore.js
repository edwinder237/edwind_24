import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireScore } from '../../../lib/api/orgGuards.js';

export default createHandler({ scope: 'org', PUT: async (req, res) => {
  const {
      scoreId,
      passed,
      overrideReason
    } = req.body;
    const updatedBy = req.orgContext.userId;

    // Validation
    if (!scoreId || passed === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Score ID and passed status are required'
      });
    }

    if (!overrideReason || overrideReason.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Override reason is required when manually changing pass/fail status'
      });
    }

    // The score must belong to an enrolment in a project of the caller's organization
    const existingScore = await requireScore(req, scoreId, {
      include: {
        courseAssessment: true
      }
    });

    // Calculate what the auto-calculated passed status would be
    const autoCalculatedPassed = existingScore.scorePercentage >= existingScore.courseAssessment.passingScore;

    // Check if this is actually an override
    if (autoCalculatedPassed === passed) {
      return res.status(400).json({
        success: false,
        message: `No override needed. Score ${existingScore.scorePercentage}% ${autoCalculatedPassed ? 'passes' : 'fails'} the ${existingScore.courseAssessment.passingScore}% threshold.`,
        autoCalculatedPassed
      });
    }

    // Update the score with override
    const updatedScore = await prisma.participant_assessment_scores.update({
      where: { id: existingScore.id },
      data: {
        passed,
        isOverridden: true,
        overrideReason: overrideReason.trim(),
        updatedBy
      },
      include: {
        courseAssessment: {
          include: {
            course: {
              select: {
                id: true,
                title: true
              }
            }
          }
        },
        participant: {
          include: {
            participant: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true
              }
            }
          }
        },
        instructor: {
          select: {
            id: true,
            firstName: true,
            lastName: true
          }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: `Pass/fail status manually overridden to ${passed ? 'PASSED' : 'FAILED'}`,
      score: withoutRecorderIds(updatedScore),
      override: {
        previousStatus: autoCalculatedPassed ? 'PASSED' : 'FAILED',
        newStatus: passed ? 'PASSED' : 'FAILED',
        reason: overrideReason.trim()
      }
    });
}
});
