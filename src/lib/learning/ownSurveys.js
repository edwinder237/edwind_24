/**
 * Curriculum surveys belong to the organisation of their curriculum. A survey
 * of another organisation answers "not found", the same as one that does not
 * exist. A survey's trigger course must be one of the organisation's own.
 *
 * `db` is req.db, or that of a transaction.
 */

import { NotFoundError } from '../errors/index.js';
import { readId, requireCourse } from './ownLearning.js';

/**
 * The caller's own survey (through its curriculum), or "not found".
 * @returns {Promise<Object>} The survey
 */
export async function requireSurvey(db, surveyId, include = undefined) {
  const survey = await db.curriculum_surveys.findFirst({ where: { id: surveyId }, ...(include && { include }) });
  if (!survey) throw new NotFoundError('Survey not found');
  return survey;
}

/**
 * A trigger course from a request: empty for none, else one of the caller's
 * own courses. On an update, the saved course is accepted as it is, so an
 * older survey can still be saved.
 * @param {number|null} [savedCourseId]
 * @returns {Promise<number|null>}
 */
export async function readTriggerCourseId(db, value, savedCourseId = null) {
  if (value === undefined || value === null || value === '' || value === 0) return null;
  const courseId = readId(value, 'course');
  if (savedCourseId !== null && courseId === savedCourseId) return courseId;
  await requireCourse(db, courseId);
  return courseId;
}
