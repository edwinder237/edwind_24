/**
 * Lists of ids sent with a curriculum (its courses and topics) must all be
 * the caller's organisation's own. A list with any other id answers
 * "not found" as a whole, before anything is saved.
 *
 * `db` is req.db, or that of a transaction.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';
import { readIdList } from './ownLearning.js';

/** Most ids one list may hold. */
export const MAX_LIST_IDS = 500;

async function readOwnIds(db, table, label, values, alreadyLinked = []) {
  const list = readIdList(values, label);
  if (list.length > MAX_LIST_IDS) throw new ValidationError(`At most ${MAX_LIST_IDS} ${label}s at a time`);
  // Ids already linked are kept as they are (e.g. a course deleted since)
  const toCheck = list.filter((id) => !alreadyLinked.includes(id));
  if (toCheck.length === 0) return list;
  const found = await db[table].findMany({ where: { id: { in: toCheck } }, select: { id: true } });
  if (found.length !== toCheck.length) {
    throw new NotFoundError(`${label[0].toUpperCase()}${label.slice(1)} not found`);
  }
  return list;
}

/**
 * Course ids, all the caller's own, without repeats.
 * @param {number[]} [alreadyLinked] - Courses the curriculum already has: kept as they are
 */
export function readOwnCourseIds(db, values, alreadyLinked = []) {
  return readOwnIds(db, 'courses', 'course', values, alreadyLinked);
}

/** Topic ids, all the caller's own, without repeats. */
export function readOwnTopicIds(db, values) {
  return readOwnIds(db, 'topics', 'topic', values);
}

/**
 * The caller's own support activity (through its curriculum), or
 * "not found".
 * @returns {Promise<Object>} The support activity
 */
export async function requireSupportActivity(db, supportActivityId) {
  const activity = await db.supportActivities.findFirst({ where: { id: supportActivityId } });
  if (!activity) throw new NotFoundError('Support activity not found');
  return activity;
}

/**
 * A course as a curriculum's answer shows it: in full when it is the
 * caller's own, else by its id only (a link kept from before the checks).
 * The organisation field itself is not answered.
 * @param {Object} course - With sub_organizationId
 * @param {number[]} subOrganizationIds
 */
export function courseForAnswer(course, subOrganizationIds) {
  if (!course) return course;
  const { sub_organizationId: owner, ...shown } = course;
  if (Array.isArray(subOrganizationIds) && subOrganizationIds.includes(owner)) return shown;
  return { id: course.id, modules: [] };
}
