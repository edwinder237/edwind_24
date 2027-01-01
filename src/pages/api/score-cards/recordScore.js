import prisma from '../../../lib/prisma';
import { LONG, day, id, number, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireEnrollee, requireAssessment } from '../../../lib/api/orgGuards.js';
import { scopedFindFirst } from '../../../lib/prisma/scopedQueries.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../lib/errors/index.js';

/** Marks the attempt that counts by the assessment's strategy. "average" counts the latest one, like "latest". */
async function recalculateCurrentScore(tx, { courseAssessmentId, participantId, strategy }) {
  const attempts = await tx.participant_assessment_scores.findMany({
    where: { courseAssessmentId, participantId },
    orderBy: { attemptNumber: 'asc' }
  });

  let counts = attempts[attempts.length - 1];
  if (strategy === 'first') counts = attempts[0];
  if (strategy === 'highest') counts = attempts.reduce((best, attempt) => (attempt.scorePercentage > best.scorePercentage ? attempt : best));

  await tx.participant_assessment_scores.updateMany({
    where: { courseAssessmentId, participantId },
    data: { isCurrent: false }
  });
  await tx.participant_assessment_scores.update({
    where: { id: counts.id },
    data: { isCurrent: true }
  });
}

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        courseAssessmentId: id('The assessment\'s number'),
        participantId: id('The participant\'s number in the project'),
        instructorId: optional(id('The instructor\'s number')),
        scoreEarned: number('The score', { min: 0 }),
        scoreMaximum: number('The maximum score', { min: 0 }),
        feedback: optional(text('The feedback', { max: LONG })),
        assessmentDate: optional(day('The day', { anyYear: true })),
      },
    },
  },
  POST: async (req, res) => {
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

    if (scoreMaximum === 0) throw new ValidationError('The maximum score of this assessment is 0');
    if (scoreEarned > scoreMaximum) throw new ValidationError('Score earned cannot exceed score maximum');

    // The enrolment must be in a project of the caller's organization
    const participant = await requireEnrollee(req, participantId);
    if (participant.status === 'removed') throw new NotFoundError('This person isn\'t in the project any more');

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
      throw new NotFoundError('Assessment not found in this project');
    }

    // An instructor, when one is named, must be the caller's organization's too
    let instructor = null;
    if (instructorId) {
      instructor = await scopedFindFirst(req.orgContext, 'instructors', {
        where: { id: instructorId },
        select: { id: true }
      });

      if (!instructor) {
        throw new NotFoundError('Instructor not found');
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
        throw new ValidationError('Retakes are not allowed for this assessment');
      }

      if (assessment.maxAttempts && attemptNumber > assessment.maxAttempts) {
        throw new ValidationError(`Maximum attempts (${assessment.maxAttempts}) exceeded`);
      }
    }

    // Multiplied first: 57 of 100 is exactly 57 %, while 0.57 * 100 is a little less
    const scorePercentage = (scoreEarned * 100) / scoreMaximum;
    const passed = scorePercentage >= assessment.passingScore;

    // The score and the mark of the one that counts are saved together
    const score = await prisma.$transaction(async (tx) => {
      const recorded = await tx.participant_assessment_scores.create({
        data: {
          courseAssessmentId: assessment.id,
          participantId: participant.id,
          instructorId: instructor ? instructor.id : null,
          attemptNumber,
          scoreEarned,
          scoreMaximum,
          scorePercentage: parseFloat(scorePercentage.toFixed(2)),
          passed,
          isOverridden: false,
          feedback,
          assessmentDate: assessmentDate ?? new Date(),
          isCurrent: false, // recalculateCurrentScore marks the one that counts
          createdBy
        }
      });
      await recalculateCurrentScore(tx, { courseAssessmentId: assessment.id, participantId: participant.id, strategy: assessment.scoreStrategy });
      return recorded;
    }).catch((error) => {
      // Two at the same moment are the same attempt: the first one is saved
      if (error?.code !== 'P2002') throw error;
      throw new ConflictError('A score for this person was saved at the same moment. Look at it before you record another one');
    });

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
