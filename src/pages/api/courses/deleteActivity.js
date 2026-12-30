import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { bumpVersion } from '../../../lib/utils/versionUtils';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { subOrgIdsOf, readId, requireActivity } from '../../../lib/learning/ownLearning';
import { createAuditLog } from '../../../lib/utils/auditLog';

export default createHandler({
  scope: 'org',
  DELETE: async (req, res) => {
    const { id, changedByName } = req.query || {};

    if (!id) {
      return res.status(400).json({ message: 'Activity ID is required' });
    }

    // The activity must be in one of the organisation's own courses
    const activityId = readId(id, 'activity');
    await requireActivity(prisma, subOrgIdsOf(req.orgContext), activityId);

    // Check if activity exists and get course info for version check
    const existingActivity = await prisma.activities.findUnique({
      where: { id: activityId },
      include: {
        module: {
          select: {
            courseId: true,
            course: {
              select: { currentVersionId: true, version: true }
            }
          }
        }
      }
    });

    if (!existingActivity) {
      return res.status(404).json({ message: 'Activity not found' });
    }

    // Check if the course's current version is locked
    if (existingActivity.module?.course?.currentVersionId) {
      const locked = await isVersionLocked(prisma, existingActivity.module.course.currentVersionId);
      if (locked) {
        return res.status(403).json({
          success: false,
          error: 'Version locked',
          message: `This course version (${existingActivity.module.course.version}) has participants who have started. Create a new draft version to make changes.`,
          requiresNewVersion: true,
          courseId: existingActivity.module.courseId
        });
      }
    }

    // Save moduleId before deletion for version bump
    const moduleId = existingActivity.moduleId;

    // Delete the activity from the database
    await prisma.activities.delete({
      where: { id: activityId },
    });

    // Bump course version (patch bump for activity changes)
    let newVersion = null;
    let previousVersion = null;
    const module = await prisma.modules.findUnique({
      where: { id: moduleId },
      select: { courseId: true },
    });
    if (module) {
      const course = await prisma.courses.findUnique({
        where: { id: module.courseId },
        select: { version: true, authorName: true },
      });
      previousVersion = course?.version;
      newVersion = bumpVersion(previousVersion, 'patch');
      await prisma.courses.update({
        where: { id: module.courseId },
        data: { version: newVersion },
      });

      // Log the audit entry
      const userName = changedByName || req.orgContext?.claims?.name || course?.authorName || 'Author';
      await createAuditLog(prisma, {
        courseId: module.courseId,
        entityType: 'activity',
        entityId: activityId,
        actionType: 'delete',
        previousVersion,
        newVersion,
        versionBumpType: 'patch',
        metadata: { deletedTitle: existingActivity.title },
        changedByName: userName,
      });
    }

    res.status(200).json({
      success: true,
      message: 'Activity deleted successfully',
      deletedActivityId: activityId,
      courseId: module?.courseId || null,
      courseVersion: newVersion,
    });
  }
});
