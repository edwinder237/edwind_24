/**
 * Projects and events of the signed-in organization.
 *
 * A project or event id from a request is only ever looked up together with
 * the sub-organizations of the verified request context, so a record of
 * another organization is simply not found.
 *
 * The rules (what is an id, which records are the caller's) are those of
 * lib/prisma/tenancy.js, shared with the route guards. Unlike a guard, a
 * lookup here answers null, and can filter linked records by the project it found.
 *
 * The database is passed in, so the unit tests run without one.
 */

import { listOf, optional } from '../api/accepts.js';
import { eventWhere, projectWhere, readSubOrganizationIds, scopeWhere, toRecordId } from '../prisma/tenancy.js';
import { inAnyCapitals } from '../users/addresses.js';

export { toRecordId };

/** Most events one request may name. */
export const MAX_EVENTS_PER_REQUEST = 500;

/**
 * @param {Object} orgContext - Verified request context
 * @returns {number[]} Sub-organization ids of the signed-in organization
 */
export function ownSubOrganizationIds(orgContext) {
  return readSubOrganizationIds(orgContext) ?? [];
}

/**
 * Event ids named by a request: a list of ids, or of objects that carry one.
 * An entry without a usable id cannot name an event, so it is left out, like
 * the id of an event that is not in the project.
 *
 * @param {unknown} list
 * @returns {number[]|null} Unique ids, or null when the list is missing or too long, or no entry has a usable id
 */
export function eventIdsFrom(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_EVENTS_PER_REQUEST) return null;
  const ids = new Set();
  for (const item of list) {
    const id = toRecordId(item && typeof item === 'object' ? item.id : item);
    if (id) ids.add(id);
  }
  return ids.size > 0 ? [...ids] : null;
}

/**
 * The sessions that a request names, for a route's `accepts`: their numbers, or the sessions themselves. One without a
 * usable number is null, and no reason to refuse the others: countEventsLeftOut counts it, and the screen says so.
 */
export const NAMED_EVENTS = optional(listOf('The list of sessions', optional({
  what: 'a session',
  read: (sent) => toRecordId(typeof sent === 'object' ? sent.id : sent),
}), { max: MAX_EVENTS_PER_REQUEST }));

/**
 * How many of the events a request named are not among those found: entries
 * without a usable id, and ids that are not events of the project. The two are
 * counted together, so the number says nothing about other projects.
 *
 * @param {unknown} list - The request's list, as given to eventIdsFrom
 * @param {Object[]} found - What findProjectEvents returned
 * @returns {number}
 */
export function countEventsLeftOut(list, found) {
  if (!Array.isArray(list)) return 0;
  const withoutId = list.filter(item => !toRecordId(item && typeof item === 'object' ? item.id : item)).length;
  const named = eventIdsFrom(list)?.length ?? 0;
  return withoutId + Math.max(0, named - found.length);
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
    where: projectWhere(id, subOrganizationIds),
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
 * @param {Object|Function} [params.include] - An include, or a function that builds one from the event's project id
 * @returns {Promise<Object|null>}
 */
export async function findOwnEvent({ db, orgContext, eventId, projectId, include }) {
  const id = toRecordId(eventId);
  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (!id || subOrganizationIds.length === 0) return null;

  const where = eventWhere(id, subOrganizationIds);
  if (projectId !== undefined && projectId !== null && projectId !== '') {
    const ownProjectId = toRecordId(projectId);
    if (!ownProjectId) return null;
    where.projectId = ownProjectId;
  }

  if (typeof include === 'function') {
    // The linked records are filtered by the event's own project, so that project is read first
    const found = await db.events.findFirst({ where, select: { id: true, projectId: true } });
    if (!found) return null;
    return db.events.findFirst({ where: { ...where, projectId: found.projectId }, include: include(found.projectId) });
  }

  return db.events.findFirst({ where, ...(include ? { include } : {}) });
}

/**
 * Includes for the people and groups linked to a project or to one of its
 * events. A link alone is not trusted: an attendee or group member must be
 * enrolled in this project and not removed, a group must be a group of this
 * project, and an instructor must belong to the signed-in organization.
 *
 * @param {Object} params
 * @param {number} params.projectId - Id of a project already found inside the signed-in organization
 * @param {Object} params.orgContext - Verified request context
 * @returns {{ eventGroups: Object, eventAttendees: Object, eventInstructors: Object, groupMembers: Object, projectInstructors: Object }}
 */
export function projectLinks({ projectId, orgContext }) {
  const enrolledHere = { projectId, status: { not: 'removed' } };
  const ownInstructor = { instructor: scopeWhere('instructors', ownSubOrganizationIds(orgContext)) };

  return {
    // events.event_groups
    eventGroups: { where: { groups: { projectId } }, include: { groups: true } },
    // events.event_attendees
    eventAttendees: { where: { enrollee: enrolledHere }, include: { enrollee: { include: { participant: true } } } },
    // events.event_instructors
    eventInstructors: { where: ownInstructor, include: { instructor: true } },
    // groups.participants
    groupMembers: { where: { participant: enrolledHere }, include: { participant: { include: { participant: true } } } },
    // projects.project_instructors
    projectInstructors: { where: ownInstructor, include: { instructor: true } }
  };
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

/** Of the people with an address in any capitals: who has it exactly, or else the only one. With several, nobody: never a guess. */
function whoHasAddress(people, address) {
  return people.find(({ email }) => email === address) ?? (new Set(people.map(({ email }) => email)).size === 1 ? people[0] : null);
}

/**
 * The person an invitation goes to, taken from the project's own records:
 * an enrolled participant, an instructor of the event, or an instructor of
 * the project. The address in the request is only used to find the record.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext - Verified request context; an instructor must belong to this organization
 * @param {number} params.projectId
 * @param {number} params.eventId
 * @param {unknown} params.email - Address from the request
 * @returns {Promise<{ email: string, firstName: string, lastName: string, type: string, participantId?: string }|null>}
 */
export async function findInviteRecipient({ db, orgContext, projectId, eventId, email }) {
  if (typeof email !== 'string') return null;
  const address = email.trim();
  if (!address || address.length > 320) return null;
  const sameAddress = inAnyCapitals(address);

  const enrolled = await db.project_participants.findMany({
    where: { projectId, status: { not: 'removed' }, participant: { email: sameAddress } },
    select: { participant: { select: { id: true, email: true, firstName: true, lastName: true } } }
  });
  if (enrolled.length > 0) {
    const person = whoHasAddress(enrolled.map(({ participant }) => participant), address);
    return person && {
      email: person.email,
      firstName: person.firstName || 'Participant',
      lastName: person.lastName || '',
      type: 'participant',
      participantId: String(person.id)
    };
  }

  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (subOrganizationIds.length === 0) return null;

  const instructorSelect = { instructor: { select: { email: true, firstName: true, lastName: true } } };
  const ownInstructor = scopeWhere('instructors', subOrganizationIds, { email: sameAddress });
  const ofEvent = await db.event_instructors.findMany({ where: { eventId, instructor: ownInstructor }, select: instructorSelect });
  const teaching = ofEvent.length > 0 ? ofEvent : await db.project_instructors.findMany({ where: { projectId, instructor: ownInstructor }, select: instructorSelect });
  const person = whoHasAddress(teaching.map(({ instructor }) => instructor), address);
  return person && {
    email: person.email,
    firstName: person.firstName || 'Instructor',
    lastName: person.lastName || '',
    type: 'instructor'
  };
}

/** Most people one request may name. */
export const MAX_PEOPLE_PER_REQUEST = 500;

/**
 * Participant ids named by a request: a list of ids, or of objects that carry
 * one (`{ participant: { id } }` as the screens send, or `{ id }`).
 *
 * @param {unknown} list
 * @returns {string[]|null} Unique ids, or null when the list is missing, empty, too long or holds something else
 */
export function participantIdsFrom(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_PEOPLE_PER_REQUEST) return null;
  const ids = new Set();
  for (const item of list) {
    let id = item;
    if (item && typeof item === 'object') {
      id = item.participant && typeof item.participant === 'object' ? item.participant.id : item.id;
    }
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) id = String(id);
    if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id)) return null;
    ids.add(id);
  }
  return [...ids];
}

/**
 * Participants of the signed-in organization among the ids a request names.
 * People of another organization, and deleted ones, are left out.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {string[]} params.participantIds
 * @param {number} [params.enrolledInProjectId] - When given, only people enrolled in this project and not removed from it
 * @param {Object} [params.select]
 * @returns {Promise<Object[]>}
 */
export async function findOwnParticipants({ db, orgContext, participantIds, enrolledInProjectId, select }) {
  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (!Array.isArray(participantIds) || participantIds.length === 0 || subOrganizationIds.length === 0) return [];

  const where = scopeWhere('participants', subOrganizationIds, { id: { in: participantIds }, deletedAt: null });
  if (enrolledInProjectId !== undefined && enrolledInProjectId !== null) {
    // The same rule as everywhere else: an enrolment in the project that is not marked as removed
    where.projects = { some: { projectId: enrolledInProjectId, status: { not: 'removed' } } };
  }

  return db.participants.findMany({ where, ...(select ? { select } : {}) });
}

/**
 * Text typed by the sender that is shown in an email: text only, trimmed, capped.
 *
 * @param {unknown} value
 * @param {number} maxLength
 * @returns {string|null}
 */
export function shortText(value, maxLength = 200) {
  if (typeof value !== 'string') return null;
  // line breaks, tabs and every other control character become a space
  const text = value.replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return text ? text.slice(0, maxLength) : null;
}
