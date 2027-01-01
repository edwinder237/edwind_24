import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { NotFoundError } from '../../../lib/errors/index.js';
import { id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { PUT: { query: { id: id('The course\'s number') } } },
  PUT: async (req, res) => {
    const { id: courseId } = req.query;

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId }
    });

    if (!existingCourse) throw new NotFoundError('Course not found');

    // Update course to inactive
    const updatedCourse = await prisma.courses.update({
      where: { id: courseId },
      data: {
        isActive: false,
        lastUpdated: new Date()
      }
    });

    res.status(200).json({
      success: true,
      message: 'Course deactivated successfully',
      courseId: courseId,
      course: updatedCourse
    });
  }
});
