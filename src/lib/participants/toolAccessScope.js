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

import { LONG, id, optional, text } from '../api/accepts.js';
import { NotFoundError, ValidationError } from '../errors/index.js';
import { ownOrNull, withOwn } from '../prisma/tenancy.js';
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
    select: { id: true, sub_organization: true, roleId: true },
  });
  if (!participant) throw new NotFoundError('Participant not found');
  return participant;
}

/** Most participants one request may change. */
export const MAX_PARTICIPANTS_PER_REQUEST = 500;

/**
 * A list of participant ids from a request: plain ids, no repeats, capped.
 * @returns {string[]}
 */
export function readParticipantIds(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new ValidationError('participantIds array is required and must not be empty');
  }
  if (values.length > MAX_PARTICIPANTS_PER_REQUEST) {
    throw new ValidationError(`At most ${MAX_PARTICIPANTS_PER_REQUEST} participants at a time`);
  }
  return [...new Set(values.map(readParticipantId))];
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
          role: own ? ownOrNull(participant.role, subOrganizationIds) : null,
          toolAccesses: own ? participant.toolAccesses || [] : [],
        },
      };
    });
}

/**
 * Checks a participant role belongs to the participant's own sub-organisation
 * and is active. An inactive role is accepted only when it is the one the
 * participant already has, so saving an unchanged participant still works.
 * @param {Object} db
 * @param {number} participantSubOrganization - participants.sub_organization
 * @param {number} roleId
 * @param {number|null} [currentRoleId] - participants.roleId
 * @returns {Promise<number>} The role id
 */
export async function requireParticipantRole(db, participantSubOrganization, roleId, currentRoleId = null) {
  if (!Number.isInteger(participantSubOrganization)) throw new NotFoundError('Role not found');
  const role = await db.sub_organization_participant_role.findFirst({
    where: { id: roleId, sub_organizationId: participantSubOrganization },
    select: { id: true, isActive: true },
  });
  if (!role) throw new NotFoundError('Role not found');
  if (role.isActive === false && roleId !== currentRoleId) {
    throw new ValidationError('This role is no longer active');
  }
  return roleId;
}

/**
 * A participant of the caller's organisation, with the role and the training recipient only when
 * they are the organisation's too. Fields the query did not ask for are not added.
 */
export function withOwnLinks(participant, subOrganizationIds) {
  return withOwn(participant, ['role', 'training_recipient'], subOrganizationIds);
}

/**
 * In a list of project enrolments, a participant of another organisation is
 * reduced to the basic fields (id, name, email, picture, status); role,
 * training recipient and tool logins are left empty. The organisation's own
 * participants are unchanged.
 * @param {Object[]} projectParticipants - With participant
 * @param {number[]} subOrganizationIds
 * @returns {Object[]}
 */
export function withForeignParticipantsReduced(projectParticipants, subOrganizationIds) {
  const ids = Array.isArray(subOrganizationIds) ? subOrganizationIds : [];
  return projectParticipants.map((enrolment) => {
    const participant = enrolment.participant;
    const shown = withOwn(enrolment, ['training_recipient'], ids);
    if (!participant) return shown;
    if (ids.includes(participant.sub_organization)) return { ...shown, participant: withOwnLinks(participant, ids) };
    return {
      ...shown,
      participant: {
        id: participant.id,
        firstName: participant.firstName,
        lastName: participant.lastName,
        email: participant.email,
        profileImg: participant.profileImg,
        participantStatus: participant.participantStatus,
        role: null,
        training_recipient: null,
        toolAccesses: [],
      },
    };
  });
}

/** Most enrolments one request may remove. */
export const MAX_ENROLMENTS_PER_REQUEST = 500;

/**
 * The caller's own enrolment (through its project), or "not found".
 * @returns {Promise<{ id: number, projectId: number }>}
 */
export async function requireEnrolment(db, subOrganizationIds, enrolmentId) {
  const ids = ownIds(subOrganizationIds, 'Participant');
  const enrolment = await db.project_participants.findFirst({
    where: { id: enrolmentId, project: { sub_organizationId: { in: ids } } },
    select: { id: true, projectId: true },
  });
  if (!enrolment) throw new NotFoundError('Participant not found');
  return enrolment;
}

/**
 * Every enrolment in the list is one of the caller's own (and of the given
 * project, if any), or "not found" for the whole list.
 * @param {Object} db
 * @param {number[]} subOrganizationIds
 * @param {number[]} enrolmentIds - Without repeats
 * @param {number|null} [projectId]
 */
export async function requireEnrolments(db, subOrganizationIds, enrolmentIds, projectId = null) {
  const ids = ownIds(subOrganizationIds, 'Participant');
  const found = await db.project_participants.findMany({
    where: {
      id: { in: enrolmentIds },
      project: { sub_organizationId: { in: ids } },
      ...(projectId ? { projectId } : {}),
    },
    select: { id: true },
  });
  if (found.length !== enrolmentIds.length) throw new NotFoundError('Participant not found');
}

/**
 * A list of enrolment ids from a request: whole numbers, no repeats, capped.
 * @returns {number[]}
 */
export function readEnrolmentIds(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new ValidationError('Participant IDs array is required');
  }
  if (values.length > MAX_ENROLMENTS_PER_REQUEST) {
    throw new ValidationError(`At most ${MAX_ENROLMENTS_PER_REQUEST} participants at a time`);
  }
  return [...new Set(values.map((value) => readNumericId(value, 'participant')))];
}

/** Longest text accepted for each participant field on update. */
export const PARTICIPANT_TEXT_LIMITS = {
  firstName: 100,
  lastName: 100,
  email: 255,
  derpartement: 100,
  tag: 100,
  notes: 5000,
  participantStatus: 50,
  participantType: 50,
  externalId: 100,
};

/**
 * A participant text field from an update: a string of limited length, or
 * empty. A value equal to the saved one is accepted as it is, so a
 * participant saved before these rules can still be edited (the edit screen
 * sends every field). Throws for anything else.
 * @param {string} name
 * @param {unknown} value
 * @param {unknown} [saved] - The participant's saved value
 */
export function readParticipantText(name, value, saved = undefined) {
  if (value === null || value === '') return value;
  if (saved !== undefined && saved !== null && value === saved) return value;
  if (typeof value !== 'string' || value.length > PARTICIPANT_TEXT_LIMITS[name]) {
    throw new ValidationError(`Invalid ${name}`);
  }
  return value;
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
 * What the two routes of a tool login accept. How long each may be, and what a link is, readToolAccessFields says:
 * it knows what is saved, and keeps that as it is
 */
export const TOOL_ACCESS_ACCEPTS = {
  tool: text('The tool', { max: LONG }),
  username: text('The username', { max: LONG }),
  accessCode: text('The access code', { max: LONG }),
  toolType: optional(text('The kind of tool', { max: LONG })),
  toolUrl: optional(text('The link', { max: LONG })),
  toolDescription: optional(text('The description', { max: LONG })),
  organizationToolId: optional(id('The organization tool\'s number'))
};

/**
 * Reads the fields of a tool login from a request body.
 * tool, username and accessCode are required strings; the others are
 * optional strings or empty. A link must be http or https. On an update,
 * a field equal to its saved value is accepted as it is, so a login saved
 * before these rules can still be edited or switched off; an optional field
 * that isn't sent is undefined, which leaves it as it is.
 * @param {Object} body
 * @param {Object} [existing] - The saved login, on an update
 * @returns {{ tool: string, toolType?: string, toolUrl?: string|null, toolDescription?: string|null, username: string, accessCode: string }}
 * @throws {ValidationError}
 */
export function readToolAccessFields(body = {}, existing = null) {
  const text = (name, { required }) => {
    const value = body?.[name];
    // A value saved before these rules is kept as it is when it is not changed
    if (existing && value === existing[name] && value !== undefined && value !== null && value !== '') {
      return value;
    }
    if (existing && value === undefined && !required) return undefined;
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

  if (toolUrl && !(existing && toolUrl === existing.toolUrl)) {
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

  return { tool, toolType: toolType === undefined ? undefined : toolType || tool.toLowerCase(), toolUrl, toolDescription, username, accessCode };
}
