import prisma from '../../../../lib/prisma';
import { createHandler } from '../../../../lib/api/createHandler';
import { subOrgIdsOf, readId } from '../../../../lib/learning/ownLearning';

/**
 * POST /api/courses/versions/publish
 * Publishes a draft version, making it the current version
 *
 * Body: { versionId, changelog?, userId }
 * - versionId: Required - the draft version to publish
 * - changelog: Optional - description of changes in this version
 * - userId: Optional - the user publishing
 */
export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { versionId: versionIdInput, changelog } = req.body || {};
    // The author is the signed-in person, never a value from the request
    const userId = req.orgContext.userId;

    if (!versionIdInput) {
      return res.status(400).json({ error: 'versionId is required' });
    }
    const versionId = readId(versionIdInput, 'version');

    // Get the version to publish: of one of the organisation's own courses only
    const ownIds = subOrgIdsOf(req.orgContext);
    const version = ownIds.length === 0 ? null : await prisma.course_versions.findFirst({
      where: { id: versionId, course: { sub_organizationId: { in: ownIds } } },
      include: {
        course: {
          select: {
            id: true,
            currentVersionId: true,
            draftVersionId: true
          }
        }
      }
    });

    if (!version) {
      return res.status(404).json({ error: 'Version not found' });
    }

    if (version.status !== 'draft') {
      return res.status(400).json({
        error: 'Only draft versions can be published',
        currentStatus: version.status
      });
    }

    // Publish in a transaction
    const publishedVersion = await prisma.$transaction(async (tx) => {
      // Archive the previous published version (if any)
      if (version.course.currentVersionId) {
        await tx.course_versions.update({
          where: { id: version.course.currentVersionId },
          data: { status: 'archived' }
        });
      }

      // Mark this version as published
      const updated = await tx.course_versions.update({
        where: { id: versionId },
        data: {
          status: 'published',
          publishedAt: new Date(),
          publishedBy: userId || null
        }
      });

      // Update module and activity versions to published
      await tx.module_versions.updateMany({
        where: { courseVersionId: versionId },
        data: {
          status: 'published',
          publishedAt: new Date()
        }
      });

      // Get module version IDs to update activity versions
      const moduleVersions = await tx.module_versions.findMany({
        where: { courseVersionId: versionId },
        select: { id: true }
      });

      if (moduleVersions.length > 0) {
        await tx.activity_versions.updateMany({
          where: {
            moduleVersionId: { in: moduleVersions.map(mv => mv.id) }
          },
          data: {
            status: 'published',
            publishedAt: new Date()
          }
        });
      }

      // Update course to set currentVersionId and clear draftVersionId
      await tx.courses.update({
        where: { id: version.courseId },
        data: {
          currentVersionId: versionId,
          draftVersionId: null,
          version: version.version // Sync the simple version string
        }
      });

      // Add changelog entry for publishing
      await tx.version_changelogs.create({
        data: {
          courseVersionId: versionId,
          changeType: 'publish',
          changeCategory: 'version_published',
          description: changelog || `Version ${version.version} published`,
          entityType: 'course',
          entityId: version.courseId,
          createdBy: userId || null
        }
      });

      return updated;
    });

    // Fetch complete published version
    const completeVersion = await prisma.course_versions.findUnique({
      where: { id: publishedVersion.id },
      include: {
        moduleVersions: {
          include: {
            activityVersions: true
          }
        },
        _count: {
          select: {
            changelogs: true
          }
        }
      }
    });

    res.status(200).json({
      success: true,
      message: `Version ${publishedVersion.version} published successfully`,
      version: completeVersion
    });
  }
});
