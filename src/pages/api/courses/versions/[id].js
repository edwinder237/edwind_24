import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { subOrgIdsOf, readId } from '../../../../lib/learning/ownLearning';
import { ownContent } from '../../../../lib/prisma/tenancy.js';

/**
 * GET /api/courses/versions/[id]
 * Get a specific version with full content
 */
export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { id } = req.query;

    if (!id) {
      return res.status(400).json({ error: 'Version ID is required' });
    }

    // A version of one of the organisation's own courses only
    const ownIds = subOrgIdsOf(req.orgContext);
    const version = ownIds.length === 0 ? null : await prisma.course_versions.findFirst({
      where: { id: readId(id, 'version'), course: { sub_organizationId: { in: ownIds } } },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            code: true,
            currentVersionId: true,
            draftVersionId: true
          }
        },
        moduleVersions: {
          where: { module: { course: ownContent(ownIds) } },
          orderBy: { moduleOrder: 'asc' },
          include: {
            module: {
              select: { id: true, title: true }
            },
            activityVersions: {
              where: { activity: { module: { course: ownContent(ownIds) } } },
              orderBy: { ActivityOrder: 'asc' },
              include: {
                activity: {
                  select: { id: true, title: true }
                }
              }
            }
          }
        },
        changelogs: {
          orderBy: { createdAt: 'desc' },
          take: 20
        },
        _count: {
          select: {
            enrollee_progress: { where: { enrollee: { project: ownContent(ownIds) } } },
            events: { where: { project: ownContent(ownIds) } }
          }
        }
      }
    });

    if (!version) {
      return res.status(404).json({
        success: false,
        error: 'Version not found'
      });
    }

    // Locked by any progress, also when it is not counted above
    const isLocked = Boolean(await prisma.courses_enrollee_progress.findFirst({ where: { courseVersionId: version.id }, select: { id: true } }));
    const isCurrent = version.course.currentVersionId === version.id;
    const isDraft = version.course.draftVersionId === version.id;

    res.status(200).json({
      success: true,
      version: {
        ...version,
        isLocked,
        isCurrent,
        isDraft,
        participantCount: version._count.enrollee_progress,
        eventCount: version._count.events
      }
    });
  }
});
