import prisma from '../../../lib/prisma';
import { id, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { MAX_SCORE, MAY_BE_LEFT_OUT, PASSING_SCORE, requirePoints } from '../../../lib/learning/assessmentFields.js';
import { requireCourse, subOrgIdsOf } from '../../../lib/learning/ownLearning.js';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        courseId: id('The course\'s number'),
        title: text('The title'),
        maxScore: MAX_SCORE,
        passingScore: PASSING_SCORE,
        ...MAY_BE_LEFT_OUT,
      },
    },
  },
  POST: async (req, res) => {
    const { courseId, ...values } = req.body;
    requirePoints(values.maxScore);

    // The course must be one of the caller's organization
    const course = await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    const assessment = await prisma.course_assessments.create({
      data: {
        ...values,
        courseId: course.id,
        createdBy: req.orgContext.userId
      },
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

    res.status(201).json({
      success: true,
      message: 'Assessment created successfully',
      assessment: withoutRecorderIds(assessment)
    });
  }
});
