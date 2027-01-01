import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';
import { bumpVersion } from '../../../lib/utils/versionUtils';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { moduleId: id('The module\'s number') } } },
  POST: async (req, res) => {
    const { moduleId } = req.body;

    // The module must be in one of the organisation's own courses
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    // Get the module info before deletion
    const moduleToDelete = await prisma.modules.findUnique({
      where: { id: moduleId },
    });

    // Save courseId before deletion for version bump
    const courseId = moduleToDelete.courseId;

    // Check if the course's current version is locked
    const courseForVersionCheck = await prisma.courses.findUnique({
      where: { id: courseId },
      select: { currentVersionId: true, version: true }
    });

    if (courseForVersionCheck?.currentVersionId) {
      const locked = await isVersionLocked(prisma, courseForVersionCheck.currentVersionId);
      if (locked) {
        return res.status(403).json({
          success: false,
          error: 'Version locked',
          message: `This course version (${courseForVersionCheck.version}) has participants who have started. Create a new draft version to make changes.`,
          requiresNewVersion: true,
          courseId: courseId
        });
      }
    }

    // Use a transaction to ensure all deletions succeed or fail together
    await prisma.$transaction(async (tx) => {
      // Delete module role assignments first
      await tx.module_participant_roles.deleteMany({
        where: { moduleId: moduleId },
      });

      // Delete activities
      await tx.activities.deleteMany({
        where: { moduleId: moduleId },
      });

      // Delete this course's checklist items related to this module. Items of
      // other courses (e.g. copies) pointing at it are kept; the database
      // clears their module when the module is deleted.
      await tx.course_checklist_items.deleteMany({
        where: { moduleId: moduleId, courseId },
      });

      // Finally delete the module itself
      await tx.modules.delete({
        where: { id: moduleId },
      });
    });

    // Bump course version (minor bump for module changes)
    const course = await prisma.courses.findUnique({
      where: { id: courseId },
      select: { version: true },
    });
    const previousVersion = course?.version;
    const newVersion = bumpVersion(previousVersion, 'minor');
    await prisma.courses.update({
      where: { id: courseId },
      data: { version: newVersion },
    });

    // Log the audit entry
    await createAuditLog(prisma, {
      courseId,
      entityType: 'module',
      entityId: moduleId,
      actionType: 'delete',
      previousVersion,
      newVersion,
      versionBumpType: 'minor',
      metadata: { deletedTitle: moduleToDelete.title },
      changedBy: req.orgContext.userId,
      changedByName: await signedInName(req),
    });

    res.status(200).json({
      success: true,
      message: 'Module and all related data deleted successfully',
      courseId: courseId,
      courseVersion: newVersion,
    });
  }
});
