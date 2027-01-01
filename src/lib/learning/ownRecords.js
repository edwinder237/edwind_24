/**
 * Parts of learning content: objectives, checklist items, role assignments.
 *
 * `db` is req.db, or that of a transaction: a record of another organisation is not found, the same as one that does
 * not exist.
 */

import { NotFoundError } from '../errors/index.js';

/**
 * The caller's own record of the given table, or "not found".
 * @param {Object} db
 * @param {string} table
 * @param {number} id
 * @param {string} label - For the error, e.g. 'Course objective'
 * @returns {Promise<Object>} The record
 */
export async function requireOwnRecord(db, table, id, label) {
  const record = await db[table].findFirst({ where: { id } });
  if (!record) throw new NotFoundError(`${label} not found`);
  return record;
}

/**
 * The sub-organisation of the caller's own course, or "not found".
 * @returns {Promise<number>}
 */
export async function ownCourseSubOrganization(db, courseId) {
  const course = await db.courses.findFirst({ where: { id: courseId }, select: { sub_organizationId: true } });
  if (!course) throw new NotFoundError('Course not found');
  return course.sub_organizationId;
}

/**
 * The sub-organisation of the caller's own module (its course's), or
 * "not found".
 * @returns {Promise<number>}
 */
export async function ownModuleSubOrganization(db, moduleId) {
  const module = await db.modules.findFirst({ where: { id: moduleId }, select: { course: { select: { sub_organizationId: true } } } });
  if (!module) throw new NotFoundError('Module not found');
  return module.course.sub_organizationId;
}

/**
 * The role is an active participant role of the given sub-organisation, or
 * "not found".
 */
export async function requireActiveRoleOf(db, subOrganizationId, roleId) {
  const role = await db.sub_organization_participant_role.findFirst({
    where: { id: roleId, sub_organizationId: subOrganizationId, isActive: true },
    select: { id: true },
  });
  if (!role) throw new NotFoundError('Role not found');
  return roleId;
}
