import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { LONG, id, number, optional, text } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';
import { placeAtTheEnd } from '../../../lib/learning/places.js';
import { readContentUrl } from '../../../lib/learning/activityLinks';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        moduleId: id('The module\'s number'),
        title: text('The title'),
        summary: optional(text('The summary', { max: LONG })),
        content: optional(text('The notes', { max: LONG })),
        contentUrl: optional(text('The link', { max: LONG })),
        duration: optional(number('The duration', { min: 0, whole: true })),
        activityType: optional(text('The type')),
        activityCategory: optional(text('The category')),
        activityStatus: optional(text('The status')),
      },
    },
  },
  POST: async (req, res) => {
    const { moduleId, title, summary, content, contentUrl, duration, activityType, activityCategory, activityStatus } = req.body;

    // Only empty, http or https links
    const link = readContentUrl(contentUrl, undefined);

    // The activity goes into a module of one of the organisation's own courses
    await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);

    // Check if the course's current version is locked before creating
    const moduleWithCourse = await prisma.modules.findUnique({
      where: { id: moduleId },
      include: {
        course: {
          select: { currentVersionId: true, version: true }
        }
      }
    });

    if (moduleWithCourse?.course?.currentVersionId) {
      const locked = await isVersionLocked(prisma, moduleWithCourse.course.currentVersionId);
      if (locked) {
        return res.status(403).json({
          success: false,
          error: 'Version locked',
          message: `This course version (${moduleWithCourse.course.version}) has participants who have started. Create a new draft version to make changes.`,
          requiresNewVersion: true,
          courseId: moduleWithCourse.courseId
        });
      }
    }

    // The activity, at the end of its module
    const activity = await prisma.$transaction(async (tx) => tx.activities.create({
      data: {
        title,
        summary,
        content,
        contentUrl: link || '',
        duration: duration || null,
        activityType: activityType ?? 'exercise',
        activityCategory: activityCategory ?? 'practice',
        activityStatus: activityStatus ?? 'draft',
        moduleId,
        ActivityOrder: await placeAtTheEnd(tx.activities, 'ActivityOrder', { moduleId }),
        published: false,
        createdAt: new Date(),
        lastUpdated: new Date(),
      },
    }));

    // Get course info (don't bump version on creation - only bump when content changes)
    const module = await prisma.modules.findUnique({
      where: { id: moduleId },
      select: { courseId: true },
    });
    let currentVersion = null;
    if (module) {
      const course = await prisma.courses.findUnique({
        where: { id: module.courseId },
        select: { version: true },
      });
      currentVersion = course?.version;

      // Log the audit entry (no version bump for creation)
      await createAuditLog(prisma, {
        courseId: module.courseId,
        entityType: 'activity',
        entityId: activity.id,
        actionType: 'create',
        metadata: { title: activity.title },
        changedBy: req.orgContext.userId,
        changedByName: await signedInName(req),
      });
    }

    res.status(201).json({
      success: true,
      message: 'Activity created successfully',
      activity,
      courseId: module?.courseId || null,
      courseVersion: currentVersion,
    });
  }
});
