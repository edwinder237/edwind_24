/**
 * Event links: the course, support activity, room and instructor an event
 * points to must belong to the caller's organisation, and its groups to the
 * event's own project (a group brings its participants into the event).
 *
 * Ownership:
 *   course            courses.sub_organizationId
 *   support activity  supportActivities -> curriculum.sub_organizationId
 *   room              rooms -> training_recipient.sub_organizationId
 *   instructor        instructors.sub_organizationId
 *   group             groups.projectId (the event's project)
 *
 * The database client is passed in, so unit tests can check the rule directly.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';

/**
 * A record id from a request: a positive whole number, or a string of digits.
 * @param {unknown} value
 * @returns {number|null} The id, or null if the value is not one
 */
export function toId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  return null;
}

const LINKS = {
  courseId: {
    label: 'Course',
    find: (db, id, ids) => db.courses.findFirst({ where: { id, sub_organizationId: { in: ids } }, select: { id: true } }),
  },
  supportActivityId: {
    label: 'Support activity',
    find: (db, id, ids) =>
      db.supportActivities.findFirst({ where: { id, curriculum: { sub_organizationId: { in: ids } } }, select: { id: true } }),
  },
  roomId: {
    label: 'Room',
    find: (db, id, ids) =>
      db.rooms.findFirst({ where: { id, training_recipient: { sub_organizationId: { in: ids } } }, select: { id: true } }),
  },
};

/**
 * Reads the link ids an event request gives.
 *   undefined  not given: leave as is
 *   null       given empty: unlink
 *   number     link to this record
 *
 * @param {Object} input - The event fields from the request
 * @returns {{ courseId?: number|null, supportActivityId?: number|null, roomId?: number|null }}
 * @throws {ValidationError} For an id that is not a whole number
 */
export function readEventLinks(input = {}) {
  const links = {};
  for (const key of Object.keys(LINKS)) {
    const value = input[key];
    if (value === undefined) continue;
    if (value === null || value === '') {
      links[key] = null;
      continue;
    }
    const id = toId(value);
    if (id === null) {
      throw new ValidationError(`Invalid ${LINKS[key].label.toLowerCase()}`);
    }
    links[key] = id;
  }
  return links;
}

/**
 * Checks every linked record belongs to one of the caller's sub-organisations.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {number[]} subOrganizationIds - From the org context
 * @param {Object} links - From readEventLinks
 * @throws {NotFoundError} For a record that does not exist in the organisation
 */
export async function verifyEventLinks(db, subOrganizationIds, links) {
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds.filter((id) => Number.isInteger(id)) : [];
  for (const [key, id] of Object.entries(links)) {
    if (id === null || id === undefined) continue; // unlinking needs no check
    if (ids.length === 0) {
      throw new NotFoundError(`${LINKS[key].label} not found`);
    }
    const found = await LINKS[key].find(db, id, ids);
    if (!found) {
      throw new NotFoundError(`${LINKS[key].label} not found`);
    }
  }
}

/**
 * The links a stored event has to records of the caller's own sub-organisations. An older event can
 * name a record of another organization; that link is left out.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {number[]} subOrganizationIds - From the org context
 * @param {Object} saved - The event as it is stored
 * @returns {Promise<{ courseId?: number, supportActivityId?: number, roomId?: number }>}
 */
export async function ownEventLinks(db, subOrganizationIds, saved) {
  const own = {};
  for (const key of Object.keys(LINKS)) {
    if (saved[key] && (await LINKS[key].find(db, saved[key], subOrganizationIds))) own[key] = saved[key];
  }
  return own;
}

/**
 * Leaves out what is not a change: an older event can name a record of another organization, which is
 * not shown, so a form sends that link back empty. The stored link then stays as it is.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {number[]} subOrganizationIds - From the org context
 * @param {Object} links - From readEventLinks
 * @param {Object} saved - The event as it is stored
 * @param {Object} [event] - The other fields sent. Another kind of event clears its course and support
 *   activity on purpose, and an event that becomes remote its room, as the form does; also hidden ones.
 * @returns {Promise<Object>}
 */
export async function withoutHiddenLinks(db, subOrganizationIds, links, saved, event = {}) {
  // An event without a stored kind is shown, and sent back, as "other". An empty text is no kind.
  const isOtherKind = (event.eventType || saved.eventType || 'other') !== (saved.eventType || 'other');
  const becomesRemote = event.deliveryMode === 'remote' && saved.deliveryMode !== 'remote';
  const cleared = { courseId: isOtherKind, supportActivityId: isOtherKind, roomId: becomesRemote };
  const changed = { ...links };
  for (const [key, id] of Object.entries(links)) {
    if (id === null && !cleared[key] && saved[key] && !(await LINKS[key].find(db, saved[key], subOrganizationIds))) delete changed[key];
  }
  return changed;
}

/**
 * Reads the instructor an event update gives.
 *   undefined  not given: leave as is
 *   null       given without an id: remove the instructor
 *   number     set this instructor
 *
 * @param {Object} input - The event fields from the request
 * @returns {number|null|undefined}
 * @throws {ValidationError} For an id that is not a whole number
 */
export function readInstructorId(input = {}) {
  if (input.instructor === undefined) return undefined;
  const raw = input.instructor?.id;
  if (raw === undefined || raw === null || raw === '') return null;
  const id = toId(raw);
  if (id === null) {
    throw new ValidationError('Invalid instructor');
  }
  return id;
}

/**
 * Checks an instructor belongs to one of the caller's sub-organisations.
 * @param {Object} db - Prisma client (or a stand-in)
 * @param {number[]} subOrganizationIds
 * @param {number|null|undefined} instructorId - From readInstructorId
 * @throws {NotFoundError}
 */
export async function verifyInstructor(db, subOrganizationIds, instructorId) {
  if (instructorId === null || instructorId === undefined) return;
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds.filter((id) => Number.isInteger(id)) : [];
  const found = ids.length
    ? await db.instructors.findFirst({ where: { id: instructorId, sub_organizationId: { in: ids } }, select: { id: true } })
    : null;
  if (!found) {
    throw new NotFoundError('Instructor not found');
  }
}

/**
 * Reads the groups an event update gives.
 * @param {unknown} selectedGroups - From the request
 * @returns {number[]|undefined} Unique ids, or undefined when not given
 * @throws {ValidationError} For a list that is not a list of whole numbers
 */
export function readGroupIds(selectedGroups) {
  if (selectedGroups === undefined) return undefined;
  if (!Array.isArray(selectedGroups)) {
    throw new ValidationError('Invalid groups');
  }
  const ids = selectedGroups.map(toId);
  if (ids.some((id) => id === null)) {
    throw new ValidationError('Invalid groups');
  }
  return [...new Set(ids)];
}

/**
 * Checks every group belongs to the event's own project.
 * @param {Object} db - Prisma client (or a stand-in)
 * @param {number} projectId - The event's project
 * @param {number[]|undefined} groupIds - From readGroupIds
 * @throws {NotFoundError}
 */
export async function verifyGroups(db, projectId, groupIds) {
  if (!groupIds || groupIds.length === 0) return;
  if (!Number.isInteger(projectId)) {
    throw new NotFoundError('Group not found');
  }
  const found = await db.groups.findMany({ where: { id: { in: groupIds }, projectId }, select: { id: true } });
  if (found.length !== groupIds.length) {
    throw new NotFoundError('Group not found');
  }
}

/**
 * Which members of a group to add to an event: only enrolments in the
 * event's own project. A group can hold an enrolment of another project
 * (added through an older route); such a person is not brought in.
 * @param {number} groupId
 * @param {number} projectId - The event's project
 * @returns {Object} Prisma where for group_participants
 */
export function groupMembersToAddWhere(groupId, projectId) {
  return { groupId, participant: { projectId } };
}

/**
 * Whom to take off an event together with some of its groups: every member, whatever their project, so nobody
 * a group brought in is left behind. Who is in a group that stays on the event as well stays too, with the
 * attendance recorded for them.
 * @param {number} eventsId
 * @param {number[]} leaving - The groups that go
 * @param {number[]} staying - The event's other groups
 * @returns {Object} Prisma where for event_attendees
 */
export function attendeesToRemoveWhere(eventsId, leaving, staying) {
  return { eventsId, enrollee: { group: { some: { groupId: { in: leaving } }, none: { groupId: { in: staying } } } } };
}
