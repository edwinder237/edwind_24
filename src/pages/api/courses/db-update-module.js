import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { bumpVersion } from '../../../lib/utils/versionUtils';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog, calculateFieldChanges, TRACKED_FIELDS } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { LONG, STAYS, id, number, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { subOrgIdsOf, requireModule } from '../../../lib/learning/ownLearning';

const accepts = {
  body: {
    moduleId: id('The module\'s number'),
    // The screen sends the module whole, as it saw it last. Its place, its level and the editor's content have routes
    // of their own, and aren't taken from here: a new title would bring back older ones
    editedModule: recordOf('The module', {
      title: optional(text('its title'), { empty: STAYS }),
      summary: optional(text('its summary', { max: LONG })),
      content: optional(text('its content', { max: LONG })),
      duration: optional(number('its duration', { whole: true })),
      customDuration: optional(number('its own duration', { whole: true })),
      moduleStatus: optional(text('its status')),
      backgroundImg: optional(text('its picture', { max: 1_000_000 })),
      published: optional(yesNo('whether it is published'), { empty: STAYS }),
    }),
  },
};

const handler = async (req, res) => {
  const { moduleId } = req.body;
  const updateData = { ...req.body.editedModule };

  // The module must be in one of the organisation's own courses
  await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);
  const existingModule = await prisma.modules.findUnique({
    where: { id: moduleId },
  });

  // Check if the course's current version is locked
  const course = await prisma.courses.findUnique({
    where: { id: existingModule.courseId },
    select: { currentVersionId: true, version: true }
  });

  if (course?.currentVersionId) {
    const locked = await isVersionLocked(prisma, course.currentVersionId);
    if (locked) {
      return res.status(403).json({
        success: false,
        error: 'Version locked',
        message: `This course version (${course.version}) has participants who have started. Create a new draft version to make changes.`,
        requiresNewVersion: true,
        courseId: existingModule.courseId
      });
    }
  }

  const updatedModule = await prisma.modules.update({
    where: { id: moduleId },
    data: updateData,
  });

  // Calculate field changes for audit log
  const fieldChanges = calculateFieldChanges(existingModule, updatedModule, TRACKED_FIELDS.module);

  // Only bump version for content changes, not title-only changes (renames)
  // Check if any content-related fields changed (not just title)
  const contentFields = ['summary', 'content', 'customDuration', 'moduleStatus', 'backgroundImg'];
  const hasContentChanges = contentFields.some(field => updateData[field] !== undefined);

  let newVersion = null;
  let previousVersion = course?.version;
  if (hasContentChanges) {
    // Bump course version (minor bump for module content changes)
    const latestCourse = await prisma.courses.findUnique({
      where: { id: existingModule.courseId },
      select: { version: true },
    });
    previousVersion = latestCourse?.version;
    newVersion = bumpVersion(previousVersion, 'minor');
    await prisma.courses.update({
      where: { id: existingModule.courseId },
      data: { version: newVersion },
    });
  }

  // Log the audit entry (always log, even for title-only changes)
  await createAuditLog(prisma, {
    courseId: existingModule.courseId,
    entityType: 'module',
    entityId: moduleId,
    actionType: 'update',
    fieldChanges,
    previousVersion,
    newVersion: newVersion || previousVersion,
    versionBumpType: hasContentChanges ? 'minor' : null,
    metadata: { title: updatedModule.title },
    changedBy: req.orgContext.userId,
    changedByName: await signedInName(req),
  });

  res.status(200).json({
    success: true,
    message: 'Module updated and saved to database',
    module: updatedModule,
    courseVersion: newVersion,
  });
};

export default createHandler({
  scope: 'org',
  accepts: { PUT: accepts, POST: accepts },
  PUT: handler,
  POST: handler
});
