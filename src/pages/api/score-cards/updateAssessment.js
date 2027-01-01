import prisma from '../../../lib/prisma';
import { STAYS, id as idKind, optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireAssessment } from '../../../lib/api/orgGuards.js';
import { MAX_SCORE, MAY_BE_LEFT_OUT, PASSING_SCORE, requirePoints } from '../../../lib/learning/assessmentFields.js';

export default createHandler({
  scope: 'org',
  accepts: {
    PUT: {
      body: {
        id: idKind('The assessment\'s number'),
        title: optional(text('The title'), { empty: STAYS }),
        maxScore: optional(MAX_SCORE, { empty: STAYS }),
        passingScore: optional(PASSING_SCORE, { empty: STAYS }),
        ...MAY_BE_LEFT_OUT,
      },
    },
  },
  PUT: async (req, res) => {
    const { id, ...values } = req.body;
    requirePoints(values.maxScore);

    // The assessment must belong to a course of the caller's organization
    const existingAssessment = await requireAssessment(req, id);

    // Update the assessment
    const updatedAssessment = await prisma.course_assessments.update({
      where: { id: existingAssessment.id },
      data: { ...values, updatedBy: req.orgContext.userId }, // what wasn't sent stays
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

    res.status(200).json({
      success: true,
      message: 'Assessment updated successfully',
      assessment: withoutRecorderIds(updatedAssessment)
    });
  }
});
