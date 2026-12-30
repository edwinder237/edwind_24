import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { id } = req.query;

    const courseId = readId(id, 'course');

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId },
      include: {
        modules: true,
        events: true,
        curriculum_courses: true
      }
    });

    if (!existingCourse) {
      return res.status(404).json({
        success: false,
        message: 'Course not found'
      });
    }

    // Check if course is being used in any curriculums or events
    const hasAssociations = existingCourse.curriculum_courses.length > 0 || existingCourse.events.length > 0;

    if (hasAssociations) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete course. It is currently being used in curriculums or scheduled events. Please remove these associations first.'
      });
    }

    // Soft delete the course (data retained for audit trail)
    await prisma.courses.update({
      where: { id: courseId },
      data: {
        deletedAt: new Date(),
        deletedBy: req.orgContext?.userId || 'unknown',
        isActive: false,
      }
    });

    res.status(200).json({
      success: true,
      message: 'Course deleted successfully',
      courseId: courseId
    });
  }
});
