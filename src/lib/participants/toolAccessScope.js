/**
 * Participant tools: participants, their tool logins, organisation tools and
 * events are looked up through the caller's organisation (its
 * sub-organisations).
 *
 * Ownership:
 *   participant        participants.sub_organization
 *   tool login         toolAccesses.participantId (a participant of the organisation)
 *   organisation tool  organization_tools.sub_organizationId
 *   event              events -> project.sub_organizationId
 *
 * The database client is passed in, so unit tests can check the rules
 * directly. A record outside the organisation answers "not found", the same
 * as one that does not exist.
 */

import { NotFoundError, ValidationError } from '../errors/index.js';
import { toId } from '../calendar/eventLinks.js';

// Participant ids are generated strings (uuid); accept only plain id characters
const PARTICIPANT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * @param {unknown} value
 * @returns {string}
 * @throws {ValidationError}
 */
export function readParticipantId(value) {
  if (typeof value !== 'string' || !PARTICIPANT_ID.test(value)) {
    throw new ValidationError('Invalid participant');
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 * @throws {ValidationError}
 */
export function readNumericId(value, label) {
  const id = toId(value);
  if (id === null) {
    throw new ValidationError(`Invalid ${label}`);
  }
  return id;
}

function ownIds(subOrganizationIds, label) {
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds.filter((id) => Number.isInteger(id)) : [];
  if (ids.length === 0) throw new NotFoundError(`${label} not found`);
  return ids;
}

/**
 * The caller's own participant, or "not found".
 */
export async function requireParticipant(db, subOrganizationIds, participantId) {
  const ids = ownIds(subOrganizationIds, 'Participant');
  const participant = await db.participants.findFirst({
    where: { id: participantId, sub_organization: { in: ids } },
    select: { id: true },
  });
  if (!participant) throw new NotFoundError('Participant not found');
  return participant;
}

/**
 * Reads and checks an organisation tool id from a request body.
 *   undefined  not given: leave as is
 *   null       given empty: no organisation tool
 *   number     one of the caller's organisation tools
 * @returns {Promise<number|null|undefined>}
 */
export async function readOwnOrganizationToolId(db, subOrganizationIds, value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const id = readNumericId(value, 'organisation tool');
  const ids = ownIds(subOrganizationIds, 'Organisation tool');
  const tool = await db.organization_tools.findFirst({
    where: { id, sub_organizationId: { in: ids } },
    select: { id: true },
  });
  if (!tool) throw new NotFoundError('Organisation tool not found');
  return id;
}

/**
 * The participant's own tool login, or "not found".
 */
export async function requireToolAccess(db, participantId, toolAccessId) {
  const toolAccess = await db.toolAccesses.findFirst({ where: { id: toolAccessId, participantId } });
  if (!toolAccess) throw new NotFoundError('Tool access not found');
  return toolAccess;
}

/**
 * An event in a project of the caller's organisation, or "not found".
 * @returns {Promise<{ id: number, projectId: number }>}
 */
export async function requireEvent(db, subOrganizationIds, eventId) {
  const ids = ownIds(subOrganizationIds, 'Event');
  const event = await db.events.findFirst({
    where: { id: eventId, project: { sub_organizationId: { in: ids } } },
    select: { id: true, projectId: true },
  });
  if (!event) throw new NotFoundError('Event not found');
  return event;
}

/**
 * Prisma `where` for an event's attendees: only enrolments in the event's own
 * project that are not removed.
 */
export function eventAttendeesWhere(eventId, projectId) {
  return { eventsId: eventId, enrollee: { projectId, status: { not: 'removed' } } };
}

/**
 * Shapes attendees for the screens. Tool logins and the role are given only
 * for participants of the caller's organisation; a participant enrolled from
 * another organisation stays in the list without them.
 * @param {Object[]} attendees - event_attendees with enrollee.participant (toolAccesses, role)
 * @param {number[]} subOrganizationIds
 */
export function shapeEventParticipants(attendees, subOrganizationIds) {
  return attendees
    .filter((attendee) => attendee.enrollee?.participant)
    .map((attendee) => {
      const participant = attendee.enrollee.participant;
      const own = subOrganizationIds.includes(participant.sub_organization);
      return {
        id: attendee.id,
        enrolleeId: attendee.enrolleeId,
        attendance_status: attendee.attendance_status,
        participant: {
          id: participant.id,
          firstName: participant.firstName,
          lastName: participant.lastName,
          email: participant.email,
          profileImg: participant.profileImg,
          role: own ? participant.role : null,
          toolAccesses: own ? participant.toolAccesses || [] : [],
        },
      };
    });
}

/**
 * Checks a participant role is one of the organisation's own.
 * @returns {Promise<number>} The role id
 */
export async function requireParticipantRole(db, subOrganizationIds, roleId) {
  const ids = ownIds(subOrganizationIds, 'Role');
  const role = await db.sub_organization_participant_role.findFirst({
    where: { id: roleId, sub_organizationId: { in: ids } },
    select: { id: true },
  });
  if (!role) throw new NotFoundError('Role not found');
  return roleId;
}

/**
 * In a list of project enrolments, tool logins are kept only for participants
 * of the caller's organisation; anyone else stays listed with none.
 * @param {Object[]} projectParticipants - With participant.toolAccesses
 * @param {number[]} subOrganizationIds
 * @returns {Object[]}
 */
export function withOwnToolAccessOnly(projectParticipants, subOrganizationIds) {
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds : [];
  return projectParticipants.map((enrolment) => {
    const participant = enrolment.participant;
    if (!participant || ids.includes(participant.sub_organization)) return enrolment;
    return { ...enrolment, participant: { ...participant, toolAccesses: [] } };
  });
}

/** Longest value accepted for each tool login field. */
export const TOOL_ACCESS_LIMITS = {
  tool: 100,
  toolType: 50,
  toolUrl: 2048,
  toolDescription: 1000,
  username: 255,
  accessCode: 255,
};

/**
 * Reads the fields of a tool login from a request body.
 * tool, username and accessCode are required strings; the others are
 * optional strings or empty. A link must be http or https.
 * @param {Object} body
 * @returns {{ tool: string, toolType: string, toolUrl: string|null, toolDescription: string|null, username: string, accessCode: string }}
 * @throws {ValidationError}
 */
export function readToolAccessFields(body = {}) {
  const text = (name, { required }) => {
    const value = body?.[name];
    if (value === undefined || value === null || value === '') {
      if (required) throw new ValidationError('Tool name, username, and access code are required');
      return null;
    }
    if (typeof value !== 'string' || value.length > TOOL_ACCESS_LIMITS[name]) {
      throw new ValidationError(`Invalid ${name}`);
    }
    return value;
  };

  const tool = text('tool', { required: true });
  const username = text('username', { required: true });
  const accessCode = text('accessCode', { required: true });
  const toolType = text('toolType', { required: false });
  const toolDescription = text('toolDescription', { required: false });
  const toolUrl = text('toolUrl', { required: false });

  if (toolUrl !== null) {
    let parsed;
    try {
      parsed = new URL(toolUrl);
    } catch {
      throw new ValidationError('Invalid toolUrl');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new ValidationError('Invalid toolUrl');
    }
  }

  return { tool, toolType: toolType || tool.toLowerCase(), toolUrl, toolDescription, username, accessCode };
}
