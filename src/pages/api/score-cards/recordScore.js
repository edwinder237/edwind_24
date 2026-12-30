import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireEnrollee, requireAssessment } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { toRecordId } from '../../../lib/prisma/tenancy.js';

// Helper function to recalculate current score based on strategy
async function recalculateCurrentScore(courseAssessmentId, participantId, strategy) {
  const allAttempts = await prisma.participant_assessment_scores.findMany({
    where: {
      courseAssessmentId,
      participantId
    },
    orderBy: { attemptNumber: 'asc' }
  });

  if (allAttempts.length === 0) return;

  let currentScoreId;

  switch (strategy) {
    case 'latest':
      currentScoreId = allAttempts[allAttempts.length - 1].id;
      break;
    case 'highest':
      currentScoreId = allAttempts.reduce((max, curr) =>
        curr.scorePercentage > max.scorePercentage ? curr : max
      ).id;
      break;
    case 'first':
      currentScoreId = allAttempts[0].id;
      break;
    case 'average':
      // For average, mark the latest as current but percentage calculation happens in queries
      currentScoreId = allAttempts[allAttempts.length - 1].id;
      break;
    default:
      currentScoreId = allAttempts[allAttempts.length - 1].id;
  }

  // Update all to isCurrent: false
  await prisma.participant_assessment_scores.updateMany({
    where: {
      courseAssessmentId,
      participantId
    },
    data: { isCurrent: false }
  });

  // Mark the selected one as current
  await prisma.participant_assessment_scores.update({
    where: { id: currentScoreId },
    data: { isCurrent: true }
  });
}

export default createHandler({ scope: 'org', POST: async (req, res) => {
  const {
      courseAssessmentId,
      participantId,
      instructorId,
      scoreEarned,
      scoreMaximum,
      feedback,
      assessmentDate
    } = req.body;
    const createdBy = req.orgContext.userId;

    // Validation
    if (!courseAssessmentId || !participantId || scoreEarned === undefined || scoreMaximum === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Course assessment ID, participant ID, score earned, and score maximum are required'
      });
    }

    if (scoreEarned < 0 || scoreMaximum <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid score values'
      });
    }

    if (scoreEarned > scoreMaximum) {
      return res.status(400).json({
        success: false,
        message: 'Score earned cannot exceed score maximum'
      });
    }

    // The enrolment must be in a project of the caller's organization
    const participant = await requireEnrollee(req, participantId);

    // The assessment must belong to a course of the caller's organization
    const assessment = await requireAssessment(req, courseAssessmentId, {
      include: {
        course: {
          select: {
            id: true,
            title: true,
            // The curriculum that brings this course into the enrolment's project
            curriculum_courses: {
              where: { currculum: { project_curriculums: { some: { projectId: participant.projectId } } } },
              select: { id: true },
              take: 1
            }
          }
        }
      }
    });

    // The score card offers the assessments of the project's own curriculums, and only those
    // can be scored
    if (assessment.course.curriculum_courses.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Assessment not found in this project'
      });
    }

    // An instructor, when one is named, must be the caller's organization's too
    let instructor = null;
    if (instructorId) {
      const wantedInstructorId = toRecordId(instructorId);
      instructor = wantedInstructorId === null ? null : await scopedFindFirst(req.orgContext, 'instructors', {
        where: { id: wantedInstructorId },
        select: { id: true }
      });

      if (!instructor) {
        return res.status(404).json({
          success: false,
          message: 'Instructor not found'
        });
      }
    }

    // Get previous attempts
    const previousAttempts = await prisma.participant_assessment_scores.findMany({
      where: {
        courseAssessmentId: assessment.id,
        participantId: participant.id
      },
      orderBy: { attemptNumber: 'desc' }
    });

    const attemptNumber = previousAttempts.length > 0 ? previousAttempts[0].attemptNumber + 1 : 1;

    // Check if retakes are allowed
    if (attemptNumber > 1) {
      if (!assessment.allowRetakes) {
        return res.status(400).json({
          success: false,
          message: 'Retakes are not allowed for this assessment'
        });
      }

      if (assessment.maxAttempts && attemptNumber > assessment.maxAttempts) {
        return res.status(400).json({
          success: false,
          message: `Maximum attempts (${assessment.maxAttempts}) exceeded`,
          currentAttempts: previousAttempts.length
        });
      }
    }

    // Calculate percentage
    const scorePercentage = (parseFloat(scoreEarned) / parseFloat(scoreMaximum)) * 100;

    // Determine if passed (auto-calculate)
    const passed = scorePercentage >= assessment.passingScore;

    // Create the score record
    const score = await prisma.participant_assessment_scores.create({
      data: {
        courseAssessmentId: assessment.id,
        participantId: participant.id,
        instructorId: instructor ? instructor.id : null,
        attemptNumber,
        scoreEarned: parseFloat(scoreEarned),
        scoreMaximum: parseFloat(scoreMaximum),
        scorePercentage: parseFloat(scorePercentage.toFixed(2)),
        passed,
        isOverridden: false,
        feedback: feedback || null,
        assessmentDate: assessmentDate ? new Date(assessmentDate) : new Date(),
        isCurrent: false, // Will be updated by recalculateCurrentScore
        createdBy
      }
    });

    // Recalculate which score should be current based on strategy
    await recalculateCurrentScore(
      assessment.id,
      participant.id,
      assessment.scoreStrategy
    );

    // Fetch the created score with relations
    const createdScore = await prisma.participant_assessment_scores.findUnique({
      where: { id: score.id },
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

    // Get all attempts for context
    const allAttempts = await prisma.participant_assessment_scores.findMany({
      where: {
        courseAssessmentId: assessment.id,
        participantId: participant.id
      },
      orderBy: { attemptNumber: 'asc' }
    });

    res.status(201).json({
      success: true,
      message: `Score recorded successfully (Attempt ${attemptNumber})`,
      score: withoutRecorderIds(createdScore),
      attemptNumber,
      totalAttempts: allAttempts.length,
      allAttempts: withoutRecorderIds(allAttempts)
    });
}
});
