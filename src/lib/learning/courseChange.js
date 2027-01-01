import prisma from '../prisma.js';
import { createAuditLog, calculateFieldChanges, TRACKED_FIELDS } from '../utils/auditLog.js';
import { bumpVersion } from '../utils/versionUtils.js';
import { signedInName } from '../api/signedInPerson.js';

/** Which part of the course's version goes up, and for which fields. Not for a module's title: another name is no other content */
const RAISES = {
  module: { part: 'minor', fields: ['summary', 'content', 'customDuration', 'moduleStatus', 'backgroundImg'] },
  activity: { part: 'patch', fields: TRACKED_FIELDS.activity },
  course: { part: null, fields: [] }, // people type its version themselves
};

/**
 * After a course, a module or an activity was saved: a line in the course's history, and a new version of the course when its
 * content is another one now. What was sent doesn't count: a screen sends the whole record. Saved as it was: neither.
 *
 * @param {Object} req - For who did it
 * @param {'course' | 'module' | 'activity'} entityType
 * @param {number} courseId
 * @param {Object} before - The whole record
 * @param {Object} after
 * @returns {Promise<string|null>} The version that the course has now
 */
export async function recordChange(req, entityType, courseId, before, after) {
  const { version: previousVersion } = await prisma.courses.findUnique({ where: { id: courseId }, select: { version: true } });
  const fieldChanges = calculateFieldChanges(before, after, TRACKED_FIELDS[entityType]);
  if (!fieldChanges) return previousVersion;

  const { part, fields } = RAISES[entityType];
  const isRaised = fields.some((field) => Object.hasOwn(fieldChanges, field));
  const newVersion = isRaised ? bumpVersion(previousVersion, part) : previousVersion;
  if (isRaised) await prisma.courses.update({ where: { id: courseId }, data: { version: newVersion } });

  await createAuditLog(prisma, {
    courseId,
    entityType,
    entityId: after.id,
    actionType: 'update',
    fieldChanges,
    previousVersion,
    newVersion,
    versionBumpType: isRaised ? part : null,
    metadata: { title: after.title },
    changedBy: req.orgContext.userId,
    changedByName: await signedInName(req),
  });
  return newVersion;
}
