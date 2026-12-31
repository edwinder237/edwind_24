import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { ownContent } from '../../../../lib/prisma/tenancy.js';
import { subOrgIdsOf, readId, requireCourse } from '../../../../lib/learning/ownLearning';

/**
 * GET /api/courses/versions?courseId=123
 * Lists all versions for a course
 */
export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { courseId } = req.query;

    if (!courseId) {
      return res.status(400).json({ error: 'courseId is required' });
    }

    // The course must be the organisation's own
    const parsedCourseId = readId(courseId, 'course');
    const ownIds = subOrgIdsOf(req.orgContext);
    await requireCourse(prisma, ownIds, parsedCourseId);

    const versions = await prisma.course_versions.findMany({
      where: { courseId: parsedCourseId },
      orderBy: { createdAt: 'desc' },
      include: {
        moduleVersions: {
          include: {
            activityVersions: true
          }
        },
        _count: {
          select: {
            changelogs: true,
            enrollee_progress: { where: { enrollee: { project: ownContent(ownIds) } } }
          }
        }
      }
    });

    // Locked by any progress, also when it is not counted above
    const withProgress = await prisma.courses_enrollee_progress.findMany({
      where: { courseVersionId: { in: versions.map(({ id }) => id) } },
      distinct: ['courseVersionId'],
      select: { courseVersionId: true }
    });
    const locked = new Set(withProgress.map(({ courseVersionId }) => courseVersionId));

    // Add computed fields
    const versionsWithMeta = versions.map(version => ({
      ...version,
      isLocked: locked.has(version.id),
      participantCount: version._count.enrollee_progress,
      changelogCount: version._count.changelogs,
      moduleCount: version.moduleVersions.length,
      activityCount: version.moduleVersions.reduce(
        (sum, m) => sum + m.activityVersions.length, 0
      )
    }));

    res.status(200).json({
      success: true,
      versions: versionsWithMeta
    });
  }
});
