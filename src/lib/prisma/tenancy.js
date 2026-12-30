/**
 * Tenancy rules: which records belong to the caller's organization.
 *
 * A record belongs to an organization through a sub-organization. A few
 * models carry the sub-organization themselves (listed in TENANCY_FIELDS);
 * every other record belongs through its parent: an event, a group or an
 * enrolment belongs to its project, and the project carries the field.
 *
 * This module only builds filters and makes yes/no decisions. It has no
 * imports and touches no database, so unit tests read it directly. The
 * scoped query helpers and the route guards use it, so the rule is written once.
 */

/**
 * The field that says which sub-organization a record belongs to, per model.
 * Most models call it `sub_organizationId`; `participants` calls it `sub_organization`.
 * A model missing from this list has no such field and cannot be scoped directly.
 */
export const TENANCY_FIELDS = Object.freeze({
  user: 'sub_organizationId',
  projects: 'sub_organizationId',
  courses: 'sub_organizationId',
  curriculums: 'sub_organizationId',
  instructors: 'sub_organizationId',
  training_recipients: 'sub_organizationId',
  course_tags: 'sub_organizationId',
  organization_tools: 'sub_organizationId',
  topics: 'sub_organizationId',
  sub_organization_participant_role: 'sub_organizationId',
  email_logs: 'sub_organizationId',
  notifications: 'sub_organizationId',
  participants: 'sub_organization'
});

/**
 * @param {unknown} model - Prisma model name
 * @returns {boolean} True if the model carries a sub-organization field
 */
export function isScopedModel(model) {
  return typeof model === 'string' && Object.prototype.hasOwnProperty.call(TENANCY_FIELDS, model);
}

/**
 * The tenancy field of a model. Throws for a model that has none: a query
 * that cannot be checked is refused, never run unchecked.
 *
 * @param {unknown} model - Prisma model name
 * @returns {string}
 */
export function tenancyFieldOf(model) {
  if (!isScopedModel(model)) {
    throw new Error(`Cannot scope "${String(model)}": it has no sub-organization field. Check its parent record instead.`);
  }
  return TENANCY_FIELDS[model];
}

/**
 * The sub-organization ids the caller may reach, or null when the context does not carry a usable list.
 *
 * @param {Object} orgContext - req.orgContext
 * @returns {number[]|null}
 */
export function readSubOrganizationIds(orgContext) {
  const ids = orgContext ? orgContext.subOrganizationIds : null;
  if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
    return null;
  }
  return ids;
}

/**
 * Adds the sub-organization filter to a where clause.
 * It is written last, so a filter on the same field in the caller's clause cannot widen it.
 *
 * @param {string} model - Prisma model name
 * @param {number[]} subOrganizationIds - From readSubOrganizationIds
 * @param {Object} [where] - The caller's where clause
 * @returns {Object}
 */
export function scopeWhere(model, subOrganizationIds, where = {}) {
  const field = tenancyFieldOf(model);
  return { ...where, [field]: { in: subOrganizationIds } };
}

/**
 * True only when a record's sub-organization is one of the caller's.
 * A record with none (undefined or null) belongs to nobody the caller can speak for.
 *
 * @param {unknown} owner - The record's sub-organization
 * @param {number[]} subOrganizationIds - From readSubOrganizationIds
 * @returns {boolean}
 */
export function ownsRecord(owner, subOrganizationIds) {
  return Number.isSafeInteger(owner) && Array.isArray(subOrganizationIds) && subOrganizationIds.includes(owner);
}

/**
 * A record id taken from a request: a positive whole number, given as a number
 * or as its plain decimal text. Anything else is not an id.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function toRecordId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value)) {
    const id = Number(value);
    return Number.isSafeInteger(id) ? id : null;
  }
  return null;
}

/** Filter: a project of the caller's organization. */
export function projectWhere(projectId, subOrganizationIds) {
  return { id: projectId, sub_organizationId: { in: subOrganizationIds } };
}

/** Filter: an event whose project is the caller's. */
export function eventWhere(eventId, subOrganizationIds) {
  return { id: eventId, project: { sub_organizationId: { in: subOrganizationIds } } };
}

/** Filter: a group whose project is the caller's. */
export function groupWhere(groupId, subOrganizationIds) {
  return { id: groupId, project: { sub_organizationId: { in: subOrganizationIds } } };
}

/**
 * Filter: an enrolment (a project participant) whose project is the caller's.
 * With a project id, the enrolment must also be in that very project.
 */
export function enrolleeWhere(enrolleeId, subOrganizationIds, projectId = null) {
  const where = { id: enrolleeId, project: { sub_organizationId: { in: subOrganizationIds } } };
  if (projectId !== null) {
    where.projectId = projectId;
  }
  return where;
}

/** Filter: an assessment whose course is the caller's. */
export function assessmentWhere(assessmentId, subOrganizationIds) {
  return { id: assessmentId, course: { sub_organizationId: { in: subOrganizationIds } } };
}

/**
 * Filter: a recorded score the caller may read or change. Both ends must be the caller's:
 * the enrolment it was recorded for (through its project) and the assessment it was
 * recorded against (through its course). A score that joins one organization's enrolment
 * to another's assessment is reached by neither of them here.
 */
export function scoreWhere(scoreId, subOrganizationIds) {
  const own = { sub_organizationId: { in: subOrganizationIds } };
  return { id: scoreId, participant: { project: own }, courseAssessment: { course: own } };
}
