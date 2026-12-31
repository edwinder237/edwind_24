/**
 * Parts of learning content (objectives, checklist items, role assignments)
 * belong to the organisation of the course, module or curriculum they hang
 * from. A record of another organisation answers "not found", the same as one
 * that does not exist.
 *
 * The database client is passed in, so unit tests can check the rules
 * directly.
 */

import { NotFoundError } from '../errors/index.js';
import { ownsRecord } from '../prisma/tenancy.js';

const own = (ids) => ({ sub_organizationId: { in: ids } });

/** How each table reaches its organisation. */
export const OWNER_WHERE = {
  course_objectives: (ids) => ({ course: own(ids) }),
  module_objectives: (ids) => ({ module: { course: own(ids) } }),
  course_checklist_items: (ids) => ({ course: own(ids) }),
  curriculum_checklist_items: (ids) => ({ curriculum: own(ids) }),
  course_participant_roles: (ids) => ({ course: own(ids) }),
  module_participant_roles: (ids) => ({ module: { course: own(ids) } }),
};

/**
 * The caller's own record of the given table, or "not found".
 * @param {Object} db
 * @param {keyof typeof OWNER_WHERE} table
 * @param {number[]} subOrganizationIds
 * @param {number} id
 * @param {string} label - For the error, e.g. 'Course objective'
 * @returns {Promise<Object>} The record
 */
export async function requireOwnRecord(db, table, subOrganizationIds, id, label) {
  const ownerWhere = OWNER_WHERE[table];
  if (!ownerWhere) throw new Error(`No owner rule for ${table}`);
  if (!Array.isArray(subOrganizationIds) || subOrganizationIds.length === 0) {
    throw new NotFoundError(`${label} not found`);
  }
  const record = await db[table].findFirst({ where: { id, ...ownerWhere(subOrganizationIds) } });
  if (!record) throw new NotFoundError(`${label} not found`);
  return record;
}

function ownIds(subOrganizationIds, label) {
  if (!Array.isArray(subOrganizationIds) || subOrganizationIds.length === 0) {
    throw new NotFoundError(`${label} not found`);
  }
  return subOrganizationIds;
}

/**
 * The sub-organisation of the caller's own course, or "not found".
 * @returns {Promise<number>}
 */
export async function ownCourseSubOrganization(db, subOrganizationIds, courseId) {
  const course = await db.courses.findFirst({
    where: { id: courseId, ...own(ownIds(subOrganizationIds, 'Course')) },
    select: { id: true, sub_organizationId: true },
  });
  if (!course) throw new NotFoundError('Course not found');
  return course.sub_organizationId;
}

/**
 * The sub-organisation of the caller's own module (its course's), or
 * "not found".
 * @returns {Promise<number>}
 */
export async function ownModuleSubOrganization(db, subOrganizationIds, moduleId) {
  const module = await db.modules.findFirst({
    where: { id: moduleId, course: own(ownIds(subOrganizationIds, 'Module')) },
    select: { id: true, course: { select: { sub_organizationId: true } } },
  });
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

/** What a query selects of a checklist item's module, so that its owner is known */
export const ITEM_MODULE = Object.freeze({ select: { id: true, title: true, course: { select: { sub_organizationId: true } } } });

/**
 * A checklist item with its module only when that is the caller's: an item of
 * a copied course can still point at the original course's module.
 * @param {Object} item - With its module, as ITEM_MODULE selects it
 * @param {number[]} subOrganizationIds
 */
export function withOwnModule(item, subOrganizationIds) {
  const { course, ...module } = item.module ?? {};
  return ownsRecord(course?.sub_organizationId, subOrganizationIds) ? { ...item, module } : { ...item, moduleId: null, module: null };
}
