import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { NotFoundError } from '../../../lib/errors/index.js';
import { bumpVersion } from '../../../lib/utils/versionUtils';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { id } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireActivity } from '../../../lib/learning/ownLearning';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';

export default createHandler({
  scope: 'org',
  accepts: { DELETE: { query: { id: id('The activity\'s number') } } },
  DELETE: async (req, res) => {
    const { id: activityId } = req.query;

    // The activity must be in one of the organisation's own courses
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

    if (!existingActivity) throw new NotFoundError('Activity not found');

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
        select: { version: true },
      });
      previousVersion = course?.version;
      newVersion = bumpVersion(previousVersion, 'patch');
      await prisma.courses.update({
        where: { id: module.courseId },
        data: { version: newVersion },
      });

      // Log the audit entry
      await createAuditLog(prisma, {
        courseId: module.courseId,
        entityType: 'activity',
        entityId: activityId,
        actionType: 'delete',
        previousVersion,
        newVersion,
        versionBumpType: 'patch',
        metadata: { deletedTitle: existingActivity.title },
        changedBy: req.orgContext.userId,
        changedByName: await signedInName(req),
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
