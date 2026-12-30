import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { withoutRecorderIds } from '../../../lib/api/responseFields.js';
import { requireCourse, subOrgIdsOf, readId } from '../../../lib/learning/ownLearning.js';

export default createHandler({ scope: 'org', POST: async (req, res) => {
  const {
      courseId,
      title,
      description,
      maxScore = 100,
      passingScore = 70,
      isActive = true,
      assessmentOrder,
      allowRetakes = true,
      maxAttempts,
      scoreStrategy = 'latest'
    } = req.body;
    const createdBy = req.orgContext.userId;

    // Validation
    if (!courseId) {
      return res.status(400).json({
        success: false,
        message: 'Course ID is required'
      });
    }

    if (!title) {
      return res.status(400).json({
        success: false,
        message: 'Assessment title is required'
      });
    }

    if (passingScore > maxScore) {
      return res.status(400).json({
        success: false,
        message: 'Passing score cannot be greater than max score'
      });
    }

    // Validate scoreStrategy
    const validStrategies = ['latest', 'highest', 'average', 'first'];
    if (!validStrategies.includes(scoreStrategy)) {
      return res.status(400).json({
        success: false,
        message: `Invalid score strategy. Must be one of: ${validStrategies.join(', ')}`
      });
    }

    // The course must be one of the caller's organization
    const course = await requireCourse(prisma, subOrgIdsOf(req.orgContext), readId(courseId, 'course'));

    // Create the assessment
    const assessment = await prisma.course_assessments.create({
      data: {
        courseId: course.id,
        title,
        description: description || null,
        maxScore: parseFloat(maxScore),
        passingScore: parseFloat(passingScore),
        isActive,
        assessmentOrder: assessmentOrder ? parseInt(assessmentOrder) : null,
        allowRetakes,
        maxAttempts: maxAttempts ? parseInt(maxAttempts) : null,
        scoreStrategy,
        createdBy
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
