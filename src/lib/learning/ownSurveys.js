/**
 * Curriculum surveys belong to the organisation of their curriculum. A survey
 * of another organisation answers "not found", the same as one that does not
 * exist. A survey's trigger course must be one of the organisation's own.
 *
 * The database client is passed in, so unit tests can check the rules
 * directly.
 */

import { NotFoundError } from '../errors/index.js';
import { readId, requireCourse } from './ownLearning.js';

/**
 * The caller's own survey (through its curriculum), or "not found".
 * @returns {Promise<Object>} The survey
 */
export async function requireSurvey(db, subOrganizationIds, surveyId, include = undefined) {
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds : [];
  const survey = ids.length === 0 ? null : await db.curriculum_surveys.findFirst({
    where: { id: surveyId, curriculum: { sub_organizationId: { in: ids } } },
    ...(include ? { include } : {}),
  });
  if (!survey) throw new NotFoundError('Survey not found');
  return survey;
}

/**
 * A trigger course from a request: empty for none, else one of the caller's
 * own courses.
 * @returns {Promise<number|null>}
 */
export async function readTriggerCourseId(db, subOrganizationIds, value) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  const courseId = readId(value, 'course');
  await requireCourse(db, subOrganizationIds, courseId);
  return courseId;
}
