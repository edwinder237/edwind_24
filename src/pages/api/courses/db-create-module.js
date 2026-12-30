import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { isVersionLocked } from '../../../lib/utils/versionProtection';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { ValidationError } from '../../../lib/errors/index.js';
import { subOrgIdsOf, readId, requireCourse } from '../../../lib/learning/ownLearning';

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

    // Create a clean module object for database insertion
    const moduleData = {
      title: module.title,
      summary: module.summary || 'Sample Summary',
      content: module.content || 'Sample Content',
      JSONContent: module.JSONContent || {},
      customDuration: module.duration || null,
      published: module.published !== undefined ? module.published : true,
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
