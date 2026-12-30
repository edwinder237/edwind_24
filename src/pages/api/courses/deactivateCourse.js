import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  PUT: async (req, res) => {
    const { id } = req.query;

    const courseId = readId(id, 'course');

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId }
    });

    if (!existingCourse) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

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
