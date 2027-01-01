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
 * The models without such a field: the link to the record that each one belongs to, and with it to an organization.
 * An event belongs to its project, an attendance to its event. A unit test holds all these lists to the schema.
 */
export const OWNED_THROUGH = Object.freeze({
  // of a project
  daily_focus: 'project', daily_training_notes: 'project', events: 'project', groups: 'project', parking_lot_items: 'project',
  project_assessment_config: 'project', project_course_checklist_progress: 'project', project_curriculum_checklist_progress: 'project',
  project_curriculums: 'project', project_instructors: 'project', project_needs_analysis: 'project', project_participants: 'project',
  project_participants_course_checklist_progress: 'project', project_settings: 'project', project_topics: 'project',
  calendar_event_mappings: 'event', event_activity_progress: 'event', event_attendees: 'event', event_groups: 'event',
  event_instructors: 'event', event_module_progress: 'event',
  group_curriculums: 'group', group_participants: 'group',
  courses_enrollee_progress: 'enrollee', participant_assessment_scores: 'participant', // an enrolment, in both
  // of a course
  course_assessments: 'course', course_audit_logs: 'course', course_checklist_items: 'course', course_instructors: 'course',
  course_objectives: 'course', course_participant_roles: 'course', course_topics: 'course', course_versions: 'course', modules: 'course',
  activities: 'module', module_objectives: 'module', module_participant_roles: 'module', module_versions: 'module',
  activity_versions: 'activity', version_changelogs: 'courseVersion',
  // of a curriculum
  curriculum_assessment_config: 'curriculum', curriculum_checklist_items: 'curriculum', curriculum_courses: 'currculum',
  curriculum_surveys: 'curriculum', curriculum_topics: 'curriculum', supportActivities: 'curriculum', training_plans: 'curriculum',
  training_plan_days: 'trainingPlan', training_plan_modules: 'day',
  // of a person in training, and of a client
  toolAccesses: 'participant', rooms: 'training_recipient'
});

/** And a second link that has to be the caller's too: a score is of an enrolment and of an assessment */
export const OWNED_ALSO_THROUGH = Object.freeze({ participant_assessment_scores: 'courseAssessment' });

/** The models that don't belong to a sub-organization, and to whom they do. req.db refuses them, with this reason */
export const OTHER_OWNERS = Object.freeze({
  ...Object.fromEntries(['user', 'calendar_integrations'].map((model) => [model, 'it belongs to a person, and people belong by their membership'])),
  ...Object.fromEntries(['organizations', 'sub_organizations', 'organization_memberships', 'subscriptions', 'subscription_history', 'usage_logs',
    'user_role_assignments', 'user_permission_overrides', 'organization_role_overrides'].map((model) => [model, 'it belongs to the organization itself'])),
  ...Object.fromEntries(['tags', 'system_roles', 'permissions', 'role_permissions', 'subscription_plans'].map((model) => [model, 'it is the same for every organization']))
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
 * The sub-organization a new record goes into when the request names none: the one the person selected,
 * as long as it is one of the organization they work in now, and otherwise the first one.
 *
 * @param {Object} orgContext - req.orgContext
 * @returns {number|null} - null when the organization has none
 */
export function subOrganizationForNew(orgContext) {
  const ids = readSubOrganizationIds(orgContext) ?? [];
  const selected = orgContext?.selectedSubOrganizationId;
  return ids.includes(selected) ? selected : ids[0] ?? null;
}

/**
 * Adds the sub-organization filter to a where clause.
 * Both hold: a sub-organization that the caller's clause chooses stays chosen, and can't lead out of the caller's own.
 * null counts as chosen, and the client refuses it where the field is never empty. It doesn't mean "all of them".
 *
 * @param {string} model - Prisma model name
 * @param {number[]} subOrganizationIds - From readSubOrganizationIds
 * @param {Object} [where] - The caller's where clause
 * @returns {Object}
 */
export function scopeWhere(model, subOrganizationIds, where = {}) {
  const field = tenancyFieldOf(model);
  const own = { [field]: { in: subOrganizationIds } };
  if (!Object.hasOwn(where ?? {}, field)) return { ...where, ...own };
  return { ...where, AND: [where.AND ?? [], own].flat() };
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

/** Filter for a list of links: only those to content of the caller's organization. */
export function ownContent(subOrganizationIds) {
  return { sub_organizationId: { in: subOrganizationIds } };
}

/**
 * A linked record (a role, a client, a course) as an answer may show it: null when it is another
 * organization's. The query has to select its sub_organizationId, which is not answered itself;
 * without it nothing is shown.
 */
export function ownOrNull(record, subOrganizationIds) {
  if (!record || !ownsRecord(record.sub_organizationId, subOrganizationIds)) return null;
  const { sub_organizationId: owner, ...shown } = record;
  return shown;
}

/** The field that holds a link's id: training_recipient -> trainingRecipientId */
export const idFieldOf = (link) => `${link.replace(/_(.)/g, (_, letter) => letter.toUpperCase())}Id`;

/**
 * A record with these links as an answer may show them: only the caller's own. Of another
 * organization's, the id goes too. A link the query did not ask for is not added.
 */
export function withOwn(record, links, subOrganizationIds) {
  const shown = { ...record };
  for (const link of links.filter((name) => name in record)) {
    shown[link] = ownOrNull(record[link], subOrganizationIds);
    if (!shown[link] && idFieldOf(link) in record) shown[idFieldOf(link)] = null;
  }
  return shown;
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

/**
 * Filter: a module of the course an event delivers, when that course is the caller's.
 * An older event can name another organization's course; its modules are not found here.
 */
export function moduleOfCourseWhere(moduleId, courseId, subOrganizationIds) {
  return { id: moduleId, courseId, course: { sub_organizationId: { in: subOrganizationIds } } };
}

/**
 * Fields that hold free-form JSON, per listed model. Everywhere else, an object in the
 * data of a write is an instruction to the database (connect, create, set, ...), not a value.
 */
export const JSON_FIELDS = Object.freeze({
  user: ['info'],
  projects: ['tags', 'location'],
  courses: ['JSONSyllabus'],
  instructors: ['qualifications', 'availability'],
  training_recipients: ['location'],
  participants: ['profilePrefs', 'credentials']
});

/**
 * The only writes through a relation the scoped helpers accept: linking to one existing
 * record by its id, or unlinking. The route looks that record up in the caller's
 * organization first. Anything not listed is refused, whatever the relation is called.
 */
export const ALLOWED_RELATION_WRITES = Object.freeze({
  projects: { user: ['connect'] }, // projects/reassign: the new owner is looked up first
  participants: { role: ['connect', 'disconnect'] } // participants/updateParticipant: the role is looked up first
});

function isAllowedRelationWrite(operations, value) {
  const entries = Object.entries(value);
  if (!operations || entries.length !== 1 || !operations.includes(entries[0][0])) {
    return false;
  }
  const [operation, target] = entries[0];
  if (operation === 'disconnect') {
    return target === true;
  }
  // connect: exactly one id, nothing nested
  return target !== null && typeof target === 'object' && Object.keys(target).length === 1
    && (typeof target.id === 'string' || Number.isInteger(target.id));
}

/**
 * The first field in the data of a write that reaches past the record itself, or null.
 * Values are primitives, dates, bytes and lists of primitives; JSON fields hold anything.
 */
export function fieldWritingElsewhere(model, data) {
  const jsonFields = JSON_FIELDS[model] || [];
  const allowed = ALLOWED_RELATION_WRITES[model] || {};
  for (const [field, value] of Object.entries(data)) {
    if (value === null || typeof value !== 'object' || jsonFields.includes(field)) continue;
    if (value instanceof Date || value instanceof Uint8Array) continue;
    if (Array.isArray(value)) {
      if (value.every((item) => item === null || typeof item !== 'object')) continue;
      return field;
    }
    if (!isAllowedRelationWrite(Object.hasOwn(allowed, field) ? allowed[field] : null, value)) {
      return field;
    }
  }
  return null;
}
