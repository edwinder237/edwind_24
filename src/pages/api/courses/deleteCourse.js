import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { NotFoundError } from '../../../lib/errors/index.js';
import { id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';
import { ownsRecord } from '../../../lib/prisma/tenancy.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: id('The course\'s number') } } },
  DELETE: async (req, res) => {
    const { id: courseId } = req.query;

    // The course must be the organisation's own
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if course exists
    const existingCourse = await prisma.courses.findUnique({
      where: { id: courseId },
      select: {
        events: { select: { project: { select: { sub_organizationId: true } } } },
        curriculum_courses: { select: { currculum: { select: { sub_organizationId: true } } } }
      }
    });

    if (!existingCourse) throw new NotFoundError('Course not found');

    // Check if course is being used in any curriculums or events
    const usedBy = [
      ...existingCourse.events.map((event) => event.project?.sub_organizationId),
      ...existingCourse.curriculum_courses.map((link) => link.currculum?.sub_organizationId)
    ];

    if (usedBy.length > 0) {
      // Only what the caller can see, and so remove, is spelled out
      const usedByOwn = usedBy.some((owner) => ownsRecord(owner, subOrgIdsOf(req.orgContext)));
      const reason = usedByOwn
        ? 'Cannot delete course. It is currently being used in curriculums or scheduled events. Please remove these associations first.'
        : 'This course is still in use and can\'t be deleted.';
      return res.status(400).json({ success: false, error: reason, message: reason });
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
