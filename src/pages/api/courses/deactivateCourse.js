import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: { PUT: { query: { id: id('The course\'s number') } } },
  PUT: async (req, res) => {
    const { id: courseId } = req.query;

    // The course must be the organisation's own
    await requireCourse(req.db, courseId);

    // Update course to inactive
    const updatedCourse = await req.db.courses.update({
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
