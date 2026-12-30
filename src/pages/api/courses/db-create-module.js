import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';

// A text field: a string, or empty
function readText(value, name, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ValidationError(`Invalid ${name}`);
    return null;
  }
  if (typeof value !== 'string') throw new ValidationError(`Invalid ${name}`);
  return value;
}

// A whole number of zero or more, or empty
function readWholeNumber(value, name) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < 0) throw new ValidationError(`Invalid ${name}`);
  return number;
}

// true or false, or the default when not given
function readFlag(value, name, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') throw new ValidationError(`Invalid ${name}`);
  return value;
}

// The editor's content: one object, or an empty one
function readContent(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid JSONContent');
  return value;
}

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { module, changedByName } = req.body || {};
    if (!module || typeof module !== 'object' || Array.isArray(module)) {
      throw new ValidationError('Invalid module');
    }

    // The module goes into one of the organisation's own courses
    const courseId = readId(module.courseId, 'course');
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

    // The screen sends customDuration; older callers send duration. Both are
    // checked; customDuration wins when both are given.
    const customDuration = readWholeNumber(module.customDuration, 'customDuration');
    const duration = readWholeNumber(module.duration, 'duration');

    // Create a clean module object for database insertion; wrong types
    // answer 400 instead of failing in the database
    const moduleData = {
      title: readText(module.title, 'title', { required: true }),
      summary: readText(module.summary, 'summary') || 'Sample Summary',
      content: readText(module.content, 'content') || 'Sample Content',
      JSONContent: readContent(module.JSONContent),
      customDuration: customDuration ?? duration,
      published: readFlag(module.published, 'published', true),
      moduleStatus: readText(module.moduleStatus, 'moduleStatus') || 'active',
      backgroundImg: readText(module.backgroundImg, 'backgroundImg') || null,
      courseId,
      moduleOrder: readWholeNumber(module.moduleOrder, 'moduleOrder') || 1,
    };

    const newModule = await prisma.modules.create({
      data: moduleData,
    });

    // Get current course version and author (don't bump on creation - only bump when content changes)
    const course = await prisma.courses.findUnique({
      where: { id: courseId },
      select: { version: true, authorName: true },
    });
    const currentVersion = course?.version;

    // Log the audit entry (no version bump for creation)
    const userName = changedByName || req.orgContext?.claims?.name || course?.authorName || 'Author';
    await createAuditLog(prisma, {
      courseId,
      entityType: 'module',
      entityId: newModule.id,
      actionType: 'create',
      metadata: { title: newModule.title },
      changedByName: userName,
    });

    res.status(200).json({
      success: true,
      message: 'Module created and saved to database',
      module: newModule,
      courseVersion: currentVersion,
    });
  }
});
