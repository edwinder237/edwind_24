import { createHandler } from '../../../lib/api/createHandler';
import { id } from '../../../lib/api/accepts.js';
import { requireCourse } from '../../../lib/learning/ownLearning';

/** True when one of the records that `db` shows uses the course */
async function isUsed(db, courseId) {
  const asked = { where: { courseId }, select: { id: true } };
  return Boolean((await db.events.findFirst(asked)) ?? (await db.curriculum_courses.findFirst(asked)));
}

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: id('The course\'s number') } } },
  DELETE: async (req, res) => {
    const { id: courseId } = req.query;

    // The course must be the organisation's own
    await requireCourse(req.db, courseId);

    // A course in use stays. Any use counts, also an older link from another organization's project or curriculum
    if (await isUsed(req.db.$raw, courseId)) {
      // Only what the caller can see, and so remove, is spelled out
      const reason = (await isUsed(req.db, courseId))
        ? 'Cannot delete course. It is currently being used in curriculums or scheduled events. Please remove these associations first.'
        : 'This course is still in use and can\'t be deleted.';
      return res.status(400).json({ success: false, error: reason, message: reason });
    }

    // Soft delete the course (data retained for audit trail)
    await req.db.courses.update({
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
