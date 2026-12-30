/**
 * Projects and events of the signed-in organization.
 *
 * A project or event id from a request is only ever looked up together with
 * the sub-organizations of the verified request context, so a record of
 * another organization is simply not found.
 *
 * The database is passed in, so the unit tests run without one.
 */

/** Most events one request may name. */
export const MAX_EVENTS_PER_REQUEST = 500;

/**
 * @param {unknown} value - An id from a request: a positive whole number, or text holding one
 * @returns {number|null}
 */
export function toRecordId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d{1,15}$/.test(value.trim())) {
    const id = Number(value.trim());
    return id > 0 ? id : null;
  }
  return null;
}

/**
 * @param {Object} orgContext - Verified request context
 * @returns {number[]} Sub-organization ids of the signed-in organization
 */
export function ownSubOrganizationIds(orgContext) {
  const ids = Array.isArray(orgContext?.subOrganizationIds) ? orgContext.subOrganizationIds : [];
  return ids.filter(id => Number.isSafeInteger(id) && id > 0);
}

/**
 * Event ids named by a request: a list of ids, or of objects that carry one.
 *
 * @param {unknown} list
 * @returns {number[]|null} Unique ids, or null when the list is missing, empty, too long or holds something else
 */
export function eventIdsFrom(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_EVENTS_PER_REQUEST) return null;
  const ids = new Set();
  for (const item of list) {
    const id = toRecordId(item && typeof item === 'object' ? item.id : item);
    if (!id) return null;
    ids.add(id);
  }
  return [...ids];
}

/**
 * A project of the signed-in organization.
 *
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} params.orgContext - Verified request context
 * @param {unknown} params.projectId - Project id from the request
 * @param {Object} [params.include]
 * @param {Object} [params.select]
 * @returns {Promise<Object|null>} The project, or null when it does not exist in this organization
 */
export async function findOwnProject({ db, orgContext, projectId, include, select }) {
  const id = toRecordId(projectId);
  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (!id || subOrganizationIds.length === 0) return null;

  return db.projects.findFirst({
    where: { id, sub_organizationId: { in: subOrganizationIds } },
    ...(include ? { include } : {}),
    ...(select ? { select } : {})
  });
}

/**
 * An event of a project of the signed-in organization.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.eventId - Event id from the request
 * @param {unknown} [params.projectId] - Project id from the request; when given, the event must belong to it
 * @param {Object} [params.include]
 * @returns {Promise<Object|null>}
 */
export async function findOwnEvent({ db, orgContext, eventId, projectId, include }) {
  const id = toRecordId(eventId);
  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (!id || subOrganizationIds.length === 0) return null;

  const where = { id, project: { sub_organizationId: { in: subOrganizationIds } } };
  if (projectId !== undefined && projectId !== null && projectId !== '') {
    const ownProjectId = toRecordId(projectId);
    if (!ownProjectId) return null;
    where.projectId = ownProjectId;
  }

  return db.events.findFirst({ where, ...(include ? { include } : {}) });
}

/**
 * The events of one project among the ids a request names, read from the
 * database. Ids of other projects are left out.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {number} params.projectId - Id of a project already found with findOwnProject
 * @param {number[]} params.eventIds
 * @param {Object} [params.include]
 * @returns {Promise<Object[]>}
 */
export async function findProjectEvents({ db, projectId, eventIds, include }) {
  if (!Array.isArray(eventIds) || eventIds.length === 0) return [];
  return db.events.findMany({
    where: { id: { in: eventIds }, projectId },
    ...(include ? { include } : {}),
    orderBy: { start: 'asc' }
  });
}

/**
 * The person an invitation goes to, taken from the project's own records:
 * an enrolled participant, an instructor of the event, or an instructor of
 * the project. The address in the request is only used to find the record.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {number} params.projectId
 * @param {number} params.eventId
 * @param {unknown} params.email - Address from the request
 * @returns {Promise<{ email: string, firstName: string, lastName: string, type: string, participantId?: string }|null>}
 */
export async function findInviteRecipient({ db, projectId, eventId, email }) {
  if (typeof email !== 'string') return null;
  const address = email.trim();
  if (!address || address.length > 320) return null;
  const sameAddress = { equals: address, mode: 'insensitive' };

  const enrolled = await db.project_participants.findFirst({
    where: { projectId, status: { not: 'removed' }, participant: { email: sameAddress } },
    select: { participant: { select: { id: true, email: true, firstName: true, lastName: true } } }
  });
  if (enrolled?.participant?.email) {
    const person = enrolled.participant;
    return {
      email: person.email,
      firstName: person.firstName || 'Participant',
      lastName: person.lastName || '',
      type: 'participant',
      participantId: String(person.id)
    };
  }

  const instructorSelect = { instructor: { select: { email: true, firstName: true, lastName: true } } };
  const teaching =
    (await db.event_instructors.findFirst({ where: { eventId, instructor: { email: sameAddress } }, select: instructorSelect })) ||
    (await db.project_instructors.findFirst({ where: { projectId, instructor: { email: sameAddress } }, select: instructorSelect }));
  if (teaching?.instructor?.email) {
    const person = teaching.instructor;
    return {
      email: person.email,
      firstName: person.firstName || 'Instructor',
      lastName: person.lastName || '',
      type: 'instructor'
    };
  }

  return null;
}
