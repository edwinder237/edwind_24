/**
 * Event links: the course, support activity and room an event points to must
 * belong to the caller's organisation.
 *
 * Ownership:
 *   course            courses.sub_organizationId
 *   support activity  supportActivities -> curriculum.sub_organizationId
 *   room              rooms -> training_recipient.sub_organizationId
 *
 * The database client is passed in, so unit tests can check the rule directly.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';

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
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) {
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
