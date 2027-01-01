import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { LONG, STAYS, anyRecord, id, number, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireCourse } from '../../../lib/learning/ownLearning';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        module: recordOf('The module', {
          courseId: id('the number of its course'),
          title: text('its title'),
          summary: optional(text('its summary', { max: LONG })),
          content: optional(text('its content', { max: LONG })),
          // The editor's
          JSONContent: optional(anyRecord('its content')),
          duration: optional(number('its duration', { min: 0, whole: true })),
          published: optional(yesNo('whether it is published'), { empty: STAYS }),
          moduleStatus: optional(text('its status')),
          backgroundImg: optional(text('its picture', { max: 1_000_000 })),
          moduleOrder: optional(number('its place in the course', { min: 0, whole: true })),
        }),
      },
    },
  },
  POST: async (req, res) => {
    const { module } = req.body;
    const { courseId } = module;

    // The module goes into one of the organisation's own courses
    await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);

    // Check if the course's current version is locked before creating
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
          courseId
        });
      }
    }

    const moduleData = {
      title: module.title,
      summary: module.summary || 'Sample Summary',
      content: module.content || 'Sample Content',
      JSONContent: module.JSONContent ?? {},
      customDuration: module.duration || null,
      published: module.published ?? true,
      moduleStatus: module.moduleStatus || 'active',
      backgroundImg: module.backgroundImg || null,
      courseId,
      moduleOrder: module.moduleOrder || 1,
    };

    const newModule = await prisma.modules.create({
      data: moduleData,
    });

    // Get current course version and author (don't bump on creation - only bump when content changes)
    const course = await prisma.courses.findUnique({
      where: { id: courseId },
      select: { version: true },
    });
    const currentVersion = course?.version;

    // Log the audit entry (no version bump for creation)
    await createAuditLog(prisma, {
      courseId,
      entityType: 'module',
      entityId: newModule.id,
      actionType: 'create',
      metadata: { title: newModule.title },
      changedBy: req.orgContext.userId,
      changedByName: await signedInName(req),
    });

    res.status(200).json({
      success: true,
      message: 'Module created and saved to database',
      module: newModule,
      courseVersion: currentVersion,
    });
  }
});
