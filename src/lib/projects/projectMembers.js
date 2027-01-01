/**
 * Putting people and groups on events, and people in groups.
 *
 * Every id from a request is looked up before anything is written:
 *   - a project, event or group must belong to the signed-in organization;
 *   - a person enrolled in a project must be a person of the signed-in organization;
 *   - the person (an enrolment in a project) must be enrolled in that same project
 *     and not removed from it (taking a removed person out of a group still works);
 *   - a group put on an event must be a group of the event's project.
 * Anything else is reported as not found, and nothing is written for it.
 *
 * The database is passed in, so the unit tests run without one.
 */

import { countNewPlaces } from '../participants/newPlaces.js';
import { groupWhere, scopeWhere } from '../prisma/tenancy.js';
import { findOwnEvent, findOwnParticipants, findOwnProject, ownSubOrganizationIds, participantIdsFrom, toRecordId } from './ownProject.js';

/** Most people or groups one request may name. */
export const MAX_LINKS_PER_REQUEST = 500;

/** Attendance values a request may set when adding a person to an event. */
export const ATTENDANCE_STATUSES = Object.freeze(['scheduled', 'present', 'absent', 'late', 'not_needed']);
export const ATTENDANCE_TYPES = Object.freeze(['individual', 'group']);

const notFound = message => ({ error: { status: 404, message } });
const invalid = message => ({ error: { status: 400, message } });

/**
 * A group of a project of the signed-in organization.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.groupId
 * @returns {Promise<{ id: number, projectId: number }|null>}
 */
export async function findOwnGroup({ db, orgContext, groupId }) {
  const id = toRecordId(groupId);
  const subOrganizationIds = ownSubOrganizationIds(orgContext);
  if (!id || subOrganizationIds.length === 0) return null;

  return db.groups.findFirst({
    where: groupWhere(id, subOrganizationIds),
    select: { id: true, projectId: true }
  });
}

/**
 * Ids named by a request: a list of ids, or of objects that carry one.
 *
 * @param {unknown} list
 * @returns {number[]|null} Unique ids (possibly none), or null when the list is too long or holds something else
 */
export function recordIdsFrom(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_LINKS_PER_REQUEST) return null;
  const ids = new Set();
  for (const item of list) {
    const id = toRecordId(item && typeof item === 'object' ? item.id : item);
    if (!id) return null;
    ids.add(id);
  }
  return [...ids];
}

/**
 * Enrolments of one project among the given ids. An enrolment marked as
 * removed is left out, as every list does, unless the caller is only taking
 * the person out of something.
 */
async function enrolmentsOfProject(db, projectId, enrolmentIds, { includeRemoved = false } = {}) {
  if (enrolmentIds.length === 0) return [];
  return db.project_participants.findMany({
    where: { id: { in: enrolmentIds }, projectId, ...(includeRemoved ? {} : { status: { not: 'removed' } }) },
    select: { id: true }
  });
}

/** Adds an attendee unless the person is already on the event. Returns the new row, or null. */
async function addAttendee(db, data) {
  const existing = await db.event_attendees.findFirst({
    where: { eventsId: data.eventsId, enrolleeId: data.enrolleeId },
    select: { id: true }
  });
  if (existing) return null;
  return db.event_attendees.create({ data });
}

/**
 * Adds one person to one event.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.eventId
 * @param {unknown} params.participantId - Id of the person's enrolment in the project
 * @param {unknown} [params.attendanceStatus]
 * @param {unknown} [params.attendanceType]
 * @returns {Promise<{ attendee: Object }|{ error: { status: number, message: string } }>}
 */
export async function addParticipantToEvent({ db, orgContext, eventId, participantId, attendanceStatus, attendanceType }) {
  if (!eventId || !participantId) return invalid('Event ID and participant ID are required');
  attendanceStatus = attendanceStatus ?? 'scheduled';
  attendanceType = attendanceType ?? 'individual';
  if (!ATTENDANCE_STATUSES.includes(attendanceStatus) || !ATTENDANCE_TYPES.includes(attendanceType)) {
    return invalid('Unknown attendance status or type');
  }

  const event = await findOwnEvent({ db, orgContext, eventId });
  if (!event) return notFound('Event not found');

  const enrolmentId = toRecordId(participantId);
  const [enrolment] = enrolmentId ? await enrolmentsOfProject(db, event.projectId, [enrolmentId]) : [];
  if (!enrolment) return notFound('Participant not found in this project');

  let attendee;
  try {
    attendee = await addAttendee(db, {
      eventsId: event.id,
      enrolleeId: enrolment.id,
      attendanceType,
      attendance_status: attendanceStatus,
      createdBy: orgContext.userId,
      updatedby: orgContext.userId
    });
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    attendee = null;
  }
  if (!attendee) return invalid('Participant is already added to this event');

  return { attendee };
}

/**
 * Adds several people and groups to one event. People and groups that are
 * not of the event's project are reported and skipped.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.eventId
 * @param {unknown} params.participants - Enrolment ids, or objects with one
 * @param {unknown} params.groups - Group ids, or objects with one
 * @returns {Promise<{ results: Object }|{ error: { status: number, message: string } }>}
 */
export async function addParticipantsAndGroupsToEvent({ db, orgContext, eventId, participants, groups }) {
  if (!eventId) return invalid('Event ID is required');

  const enrolmentIds = recordIdsFrom(participants);
  const groupIds = recordIdsFrom(groups);
  if (!enrolmentIds || !groupIds) return invalid('Participants and groups must be lists of ids');

  const event = await findOwnEvent({ db, orgContext, eventId });
  if (!event) return notFound('Event not found');

  const results = { addedParticipants: [], addedGroups: [], errors: [] };

  // What is not of this project is reported and skipped; this is decided before anything is written
  const ownEnrolments = new Set((await enrolmentsOfProject(db, event.projectId, enrolmentIds)).map(row => row.id));
  const ownGroups = groupIds.length > 0
    ? await db.groups.findMany({ where: { id: { in: groupIds }, projectId: event.projectId }, select: { id: true } })
    : [];
  const ownGroupIds = new Set(ownGroups.map(row => row.id));

  for (const enrolmentId of enrolmentIds) {
    if (!ownEnrolments.has(enrolmentId)) results.errors.push({ type: 'participant', id: enrolmentId, error: 'Not found in this project' });
  }
  for (const groupId of groupIds) {
    if (!ownGroupIds.has(groupId)) results.errors.push({ type: 'group', id: groupId, error: 'Not found in this project' });
  }

  const peopleToAdd = enrolmentIds.filter(id => ownEnrolments.has(id));
  const groupsToAdd = groupIds.filter(id => ownGroupIds.has(id));

  // Everything is written in one step: all of it, or none of it. Rows that already exist are left as they are.
  const by = { createdBy: orgContext.userId, updatedby: orgContext.userId };
  await db.$transaction(async tx => {
    if (peopleToAdd.length > 0) {
      results.addedParticipants = await tx.event_attendees.createManyAndReturn({
        data: peopleToAdd.map(enrolleeId => ({ eventsId: event.id, enrolleeId, attendance_status: 'scheduled', attendanceType: 'individual', ...by })),
        skipDuplicates: true
      });
    }

    if (groupsToAdd.length > 0) {
      results.addedGroups = await tx.event_groups.createManyAndReturn({
        data: groupsToAdd.map(groupId => ({ eventsId: event.id, groupId })),
        skipDuplicates: true
      });
    }

    const newGroupIds = results.addedGroups.map(link => link.groupId);
    if (newGroupIds.length > 0) {
      // Members of the newly added groups who are enrolled in this project and not removed
      const members = await tx.group_participants.findMany({
        where: { groupId: { in: newGroupIds }, participant: { projectId: event.projectId, status: { not: 'removed' } } },
        select: { participantId: true }
      });
      const memberIds = [...new Set(members.map(member => member.participantId))];
      if (memberIds.length > 0) {
        await tx.event_attendees.createMany({
          data: memberIds.map(enrolleeId => ({ eventsId: event.id, enrolleeId, attendance_status: 'scheduled', attendanceType: 'group', ...by })),
          skipDuplicates: true
        });
      }
    }
  });

  return { results };
}

/** Somebody's place at a session where nothing is recorded of them yet: no other place goes when a group or a project is left. */
const NOT_RECORDED = { attendance_status: 'scheduled' };

/** Who was only planned for a session and came with a group: nobody else ever goes because a group changes. */
const ONLY_PLANNED = { ...NOT_RECORDED, attendanceType: 'group' };

/**
 * The one rule for sessions when somebody leaves a group, a group leaves a session, or a group is deleted.
 * Call it after that change, in the same transaction.
 *
 * Off a session goes who came with a group, has nothing recorded yet, and has no group on it any more. What was
 * recorded (present, late, absent, not needed) stays, because the training record and the report are made of it.
 * Who was added on their own stays too.
 *
 * What is recorded is asked in the delete itself and not before it. So when the attendance is marked at the same
 * moment, the database lets one of the two wait: a mark that is saved is never deleted.
 *
 * When two people change two groups of one person in the same instant, neither sees the other's change, and the person
 * can stay on a session too many. Here, a lock on the person's enrolment (SELECT … FOR UPDATE) would cure that.
 *
 * @param {Object} tx
 * @param {{ eventIds: number[], enrolleeIds: number[] }} params - The sessions and the people that the change was about
 * @returns {Promise<number[]>} The sessions that somebody went off
 */
export async function takeOffWithoutGroup(tx, { eventIds, enrolleeIds }) {
  if (eventIds.length === 0 || enrolleeIds.length === 0) return [];
  const planned = await tx.event_attendees.findMany({
    where: { eventsId: { in: eventIds }, enrolleeId: { in: enrolleeIds }, ...ONLY_PLANNED },
    select: { eventsId: true },
    distinct: ['eventsId']
  });

  const left = [];
  for (const { eventsId } of planned) {
    const { count } = await tx.event_attendees.deleteMany({
      where: {
        eventsId,
        enrolleeId: { in: enrolleeIds },
        ...ONLY_PLANNED,
        // A group of another project that is on the session holds nobody there
        enrollee: { group: { none: { group: { event_groups: { some: { eventsId } }, project: { events: { some: { id: eventsId } } } } } } }
      }
    });
    if (count > 0) left.push(eventsId);
  }
  return left;
}

/**
 * Takes one person off one session because they go to another: not where something is recorded of them.
 *
 * @param {Object} tx
 * @param {{ eventId: number, enrolleeId: number }} params
 * @returns {Promise<{ count: number, stays: boolean }>} Whether they went off, or stay with what is recorded
 */
export async function takeOffUnlessRecorded(tx, { eventId, enrolleeId }) {
  const place = { eventsId: eventId, enrolleeId };
  const { count } = await tx.event_attendees.deleteMany({ where: { ...place, ...NOT_RECORDED } });
  return { count, stays: count === 0 && await tx.event_attendees.count({ where: place }) > 0 };
}

/**
 * Takes people out of their project: out of its groups, off the sessions that they were only planned for, and marked
 * as removed, in one step. What was recorded of them stays, by the same rule as above: the training record and the
 * report go on showing it, and the project's own pages leave the person out (attendeesStillIn).
 *
 * A person who comes back gets this same enrolment again, and so finds their attendance as it was.
 *
 * @param {Object} db
 * @param {number[]} enrolmentIds - Already found to be the caller's own
 * @returns {Promise<{ groups: number, sessions: number, people: number }>} How many of each ended
 */
export const takeOutOfProject = (db, enrolmentIds) => db.$transaction(tx => leaveProject(tx, enrolmentIds));

/** The same as part of a larger step: `tx` is its transaction */
export async function leaveProject(tx, enrolmentIds) {
  const groups = await tx.group_participants.deleteMany({ where: { participantId: { in: enrolmentIds } } });
  const sessions = await tx.event_attendees.deleteMany({ where: { enrolleeId: { in: enrolmentIds }, ...NOT_RECORDED } });
  const people = await tx.project_participants.updateMany({ where: { id: { in: enrolmentIds } }, data: { status: 'removed' } });
  return { groups: groups.count, sessions: sessions.count, people: people.count };
}

/**
 * The people of a session who are still in its project, for the project's own pages, lists and counts. Who left keeps
 * what is recorded of them, and only the training record and the report show that. Asked here and not in the query:
 * fetchProjectAgenda.js says why.
 *
 * @param {Array<{ enrollee: { status: string } }>} attendees - Read with the status of their enrolment
 */
export const attendeesStillIn = attendees => attendees.filter(({ enrollee }) => enrollee.status !== 'removed');

/**
 * The same for the people of a group: its size, its progress and what is planned for it. Before, people taken out
 * several at once stayed in their groups.
 *
 * @param {Array<{ participant: { status: string } }>} members - Read with the status of their enrolment
 */
export const membersStillIn = members => members.filter(({ participant }) => participant.status !== 'removed');

/** Everybody in these groups, whatever their project: nobody that a group brought along is left behind. */
export async function membersOfGroups(db, groupIds) {
  if (groupIds.length === 0) return [];
  const members = await db.group_participants.findMany({ where: { groupId: { in: groupIds } }, select: { participantId: true } });
  return [...new Set(members.map(member => member.participantId))];
}

/** Events of the project that have this group, as a list of event ids. */
async function eventIdsOfGroup(db, projectId, groupId) {
  const links = await db.event_groups.findMany({
    where: { groupId, event: { projectId } },
    select: { eventsId: true }
  });
  return links.map(link => link.eventsId);
}

/**
 * Puts people on events as group attendees. Someone already on an event
 * keeps the attendance recorded for them (present, absent, ...).
 */
async function scheduleOnEvents(db, eventIds, enrolleeIds) {
  if (eventIds.length === 0 || enrolleeIds.length === 0) return;
  await db.event_attendees.createMany({
    data: eventIds.flatMap(eventsId => enrolleeIds.map(enrolleeId => ({ eventsId, enrolleeId, attendance_status: 'scheduled', attendanceType: 'group' }))),
    skipDuplicates: true
  });
}

/**
 * Adds one person to one group, and to the project's events that have the group.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.groupId
 * @param {unknown} params.participantId - Id of the person's enrolment in the project
 * @returns {Promise<{ group: Object, affectedEventIds: number[] }|{ error: { status: number, message: string } }>}
 */
export async function addParticipantToGroup({ db, orgContext, groupId, participantId }) {
  if (!groupId || !participantId) return invalid('Group ID and Participant ID are required');

  const group = await findOwnGroup({ db, orgContext, groupId });
  if (!group) return notFound('Group not found');

  const enrolmentId = toRecordId(participantId);
  const [enrolment] = enrolmentId ? await enrolmentsOfProject(db, group.projectId, [enrolmentId]) : [];
  if (!enrolment) return notFound('Participant not found in project participants');

  const existing = await db.group_participants.findFirst({
    where: { groupId: group.id, participantId: enrolment.id },
    select: { id: true }
  });
  if (existing) return invalid('Participant is already in this group');

  // The membership and the events that follow from it are written in one step
  const affectedEventIds = await db.$transaction(async tx => {
    await tx.group_participants.create({ data: { groupId: group.id, participantId: enrolment.id } });
    const eventIds = await eventIdsOfGroup(tx, group.projectId, group.id);
    await scheduleOnEvents(tx, eventIds, [enrolment.id]);
    return eventIds;
  });

  const updatedGroup = await db.groups.findFirst({
    where: { id: group.id, projectId: group.projectId },
    include: {
      participants: {
        // Members enrolled in this project only
        where: { participant: { projectId: group.projectId, status: { not: 'removed' } } },
        include: {
          participant: {
            include: {
              participant: {
                select: { id: true, firstName: true, lastName: true, email: true, derpartement: true, profileImg: true }
              }
            }
          }
        }
      }
    }
  });

  return { group: updatedGroup, affectedEventIds };
}

/**
 * Moves one person out of a group, into a group, or from one to the other,
 * and keeps the project's events in step. Runs in one transaction.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.participantId - Id of the person's enrolment in the project
 * @param {unknown} [params.fromGroupId]
 * @param {unknown} [params.toGroupId]
 * @returns {Promise<{ result: Object }|{ error: { status: number, message: string } }>}
 */
export async function moveParticipantBetweenGroups({ db, orgContext, participantId, fromGroupId, toGroupId }) {
  if (!participantId) return invalid('Participant ID is required');
  if (!fromGroupId && !toGroupId) return invalid('At least one of fromGroupId or toGroupId must be specified');

  const fromGroup = fromGroupId ? await findOwnGroup({ db, orgContext, groupId: fromGroupId }) : null;
  const toGroup = toGroupId ? await findOwnGroup({ db, orgContext, groupId: toGroupId }) : null;
  if ((fromGroupId && !fromGroup) || (toGroupId && !toGroup)) return notFound('Group not found');
  if (fromGroup && toGroup && fromGroup.projectId !== toGroup.projectId) return notFound('Group not found');

  const projectId = (fromGroup || toGroup).projectId;
  const enrolmentId = toRecordId(participantId);
  // Joining a group needs a live enrolment; only leaving one also works for a removed person
  const [enrolment] = enrolmentId ? await enrolmentsOfProject(db, projectId, [enrolmentId], { includeRemoved: !toGroup }) : [];
  if (!enrolment) return notFound('Participant not found in project participants');

  const result = await db.$transaction(async tx => {
    const operations = [];
    const eventsToAddTo = [];
    let leftEventIds = [];

    if (fromGroup) {
      const removed = await tx.group_participants.deleteMany({
        where: { participantId: enrolment.id, groupId: fromGroup.id }
      });
      operations.push({ type: 'remove', groupId: fromGroupId, count: removed.count });
      // Events are touched only when the person really was in the group
      if (removed.count > 0) leftEventIds = await eventIdsOfGroup(tx, projectId, fromGroup.id);
    }

    if (toGroup) {
      const existing = await tx.group_participants.findFirst({
        where: { participantId: enrolment.id, groupId: toGroup.id },
        select: { id: true }
      });
      if (existing) {
        operations.push({ type: 'add', groupId: toGroupId, result: 'already_member' });
      } else {
        const added = await tx.group_participants.create({ data: { participantId: enrolment.id, groupId: toGroup.id } });
        operations.push({ type: 'add', groupId: toGroupId, result: added });
        eventsToAddTo.push(...await eventIdsOfGroup(tx, projectId, toGroup.id));
        await scheduleOnEvents(tx, eventsToAddTo, [enrolment.id]);
      }
    }

    // Only now: an event that the new group is on as well keeps the person
    const eventsToRemoveFrom = await takeOffWithoutGroup(tx, { eventIds: leftEventIds, enrolleeIds: [enrolment.id] });

    return {
      operations,
      participantId: enrolment.id,
      fromGroupId: fromGroup ? fromGroup.id : null,
      toGroupId: toGroup ? toGroup.id : null,
      eventsToRemoveFrom,
      eventsToAddTo
    };
  });

  return { result };
}

/**
 * Puts a person in a project. Whoever was taken out of it gets the same enrolment again, with what is recorded there.
 *
 * @param {Object} tx
 * @param {{ id: number, trainingRecipientId: number }} project - Found inside the signed-in organization
 * @param {string} participantId - The same
 * @returns {Promise<number>} The number of the enrolment
 */
export async function enrol(tx, project, participantId) {
  const place = { projectId: project.id, participantId };
  const enrolled = await tx.project_participants.findFirst({ where: place, select: { id: true, status: true } });
  if (enrolled?.status === 'active') return enrolled.id;

  const data = { status: 'active', trainingRecipientId: project.trainingRecipientId };
  const { id } = enrolled
    ? await tx.project_participants.update({ where: { id: enrolled.id }, data, select: { id: true } })
    : await tx.project_participants.create({ data: { ...place, ...data }, select: { id: true } });
  return id;
}

/**
 * Puts several people in a project, each as `enrol` does.
 *
 * @param {Object} tx
 * @param {{ id: number, trainingRecipientId: number }} project - Found inside the signed-in organization
 * @param {string[]} participantIds - The same, each once
 */
export async function enrolAll(tx, project, participantIds) {
  const enrolled = await tx.project_participants.findMany({
    where: { projectId: project.id, participantId: { in: participantIds } },
    select: { id: true, participantId: true, status: true }
  });
  const data = { status: 'active', trainingRecipientId: project.trainingRecipientId };

  const again = enrolled.filter(({ status }) => status !== 'active').map(({ id }) => id);
  if (again.length > 0) await tx.project_participants.updateMany({ where: { id: { in: again } }, data });

  const already = new Set(enrolled.map(({ participantId }) => participantId));
  const joining = participantIds.filter((participantId) => !already.has(participantId));
  if (joining.length > 0) {
    await tx.project_participants.createMany({ data: joining.map((participantId) => ({ projectId: project.id, participantId, ...data })) });
  }
}

/**
 * Enrols people the organization already holds into one of its projects.
 * People already enrolled are left alone, or made active again if they were
 * not. Ids that are not people of this organization are counted and skipped.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.projectId
 * @param {unknown} params.participants - Participant ids, or objects with one
 * @param {Function} [params.checkLimit] - `count => ({ allowed, status, body })` for the people who take a new place in the plan
 * @returns {Promise<{ projectId: number, created: number, reactivated: number, notFound: number }|{ error: Object }>}
 */
export async function enrolParticipants({ db, orgContext, projectId, participants, checkLimit }) {
  const participantIds = participantIdsFrom(participants);
  if (!participantIds) return invalid('Participants must be a list of participant ids');

  const project = await findOwnProject({ db, orgContext, projectId, select: { id: true, trainingRecipientId: true } });
  if (!project) return notFound('Project not found');
  if (!project.trainingRecipientId) {
    return invalid('Cannot add participants: project must be linked to a training recipient');
  }

  const people = await findOwnParticipants({ db, orgContext, participantIds, select: { id: true } });
  const ownIds = people.map(person => person.id);

  const enrolments = ownIds.length > 0
    ? await db.project_participants.findMany({
        where: { projectId: project.id, participantId: { in: ownIds } },
        select: { id: true, participantId: true, status: true }
      })
    : [];
  const enrolledIds = new Set(enrolments.map(enrolment => enrolment.participantId));
  const toReactivate = enrolments.filter(enrolment => enrolment.status !== 'active').map(enrolment => enrolment.id);
  const toCreate = ownIds.filter(id => !enrolledIds.has(id));

  const newPlaces = toCreate.length > 0 && checkLimit ? await countNewPlaces(db, toCreate.length, { id: { in: toCreate } }) : 0;
  if (newPlaces > 0) {
    const limit = await checkLimit(newPlaces);
    if (!limit.allowed) return { error: { status: limit.status, body: limit.body } };
  }

  let reactivated = 0;
  if (toReactivate.length > 0) {
    const updated = await db.project_participants.updateMany({
      where: { id: { in: toReactivate }, projectId: project.id },
      data: { status: 'active', trainingRecipientId: project.trainingRecipientId }
    });
    reactivated = updated.count;
  }

  let created = 0;
  if (toCreate.length > 0) {
    const result = await db.project_participants.createMany({
      data: toCreate.map(participantId => ({
        projectId: project.id,
        participantId,
        trainingRecipientId: project.trainingRecipientId,
        status: 'active'
      })),
      skipDuplicates: true
    });
    created = result.count;
  }

  return { projectId: project.id, created, reactivated, notFound: participantIds.length - ownIds.length };
}

/**
 * Puts people of a project in one of its groups, and on the sessions that the group is on. Who is in it already stays.
 *
 * @param {Object} tx
 * @param {{ projectId: number, groupId: number, enrolleeIds: number[] }} params - All of one project
 * @returns {Promise<number>} How many joined
 */
export async function joinGroup(tx, { projectId, groupId, enrolleeIds }) {
  const members = await tx.group_participants.findMany({ where: { groupId, participantId: { in: enrolleeIds } }, select: { participantId: true } });
  const already = new Set(members.map(member => member.participantId));
  const joining = enrolleeIds.filter(id => !already.has(id));
  if (joining.length === 0) return 0;

  await tx.group_participants.createMany({ data: joining.map(participantId => ({ groupId, participantId })), skipDuplicates: true });
  await scheduleOnEvents(tx, await eventIdsOfGroup(tx, projectId, groupId), joining);
  return joining.length;
}

/**
 * Puts several people of one project in a group, with its events, or takes them out of all their groups.
 * Runs in one transaction. An id that isn't of this project is refused before anything is written.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {number} params.projectId
 * @param {number[]} params.participantIds - Ids of the people's enrolments in the project
 * @param {number|null} params.groupId - null: out of all of them
 * @returns {Promise<{ result: { assignedCount: number, removedCount: number } }|{ error: Object }>}
 */
export async function assignParticipantsToGroup({ db, orgContext, projectId, participantIds, groupId }) {
  const project = await findOwnProject({ db, orgContext, projectId, select: { id: true } });
  if (!project) return notFound('Project not found or not accessible');

  // As when one person is moved: a removed person can leave a group, but not join one
  const named = [...new Set(participantIds)];
  const found = new Set((await enrolmentsOfProject(db, project.id, named, { includeRemoved: groupId === null })).map(row => row.id));
  const missing = named.filter(id => !found.has(id));
  if (missing.length > 0) return notFound(`Project participants not found: ${missing.join(', ')}`);

  if (groupId === null) {
    const removedCount = await db.$transaction(async tx => {
      const memberships = await tx.group_participants.findMany({ where: { participantId: { in: named } }, select: { groupId: true } });
      const groupIds = [...new Set(memberships.map(membership => membership.groupId))];
      const removed = await tx.group_participants.deleteMany({ where: { participantId: { in: named } } });
      const links = await tx.event_groups.findMany({ where: { groupId: { in: groupIds } }, select: { eventsId: true }, distinct: ['eventsId'] });
      await takeOffWithoutGroup(tx, { eventIds: links.map(link => link.eventsId), enrolleeIds: named });
      return removed.count;
    });
    return { result: { assignedCount: 0, removedCount } };
  }

  const group = await db.groups.findFirst({ where: { id: groupId, projectId: project.id }, select: { id: true } });
  if (!group) return notFound('Group not found or does not belong to this project');

  const assignedCount = await db.$transaction(tx => joinGroup(tx, { projectId: project.id, groupId: group.id, enrolleeIds: named }));
  return { result: { assignedCount, removedCount: 0 } };
}

/** What the enrolment list shows about a person: no tool logins, preferences or notes. */
const ENROLLED_PERSON_FIELDS = {
  id: true,
  firstName: true,
  middleName: true,
  lastName: true,
  email: true,
  participantStatus: true,
  participantType: true,
  derpartement: true,
  tag: true,
  roleId: true,
  profileImg: true,
  externalId: true,
  trainingRecipientId: true,
  sub_organization: true,
  training_recipient: { select: { id: true, name: true, sub_organizationId: true } }
};

/**
 * The enrolments of one project, for the list a screen shows after adding people. The route
 * passes them through projectAnswer, which reads the owners selected here.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {number} params.projectId - Id of a project already found inside the signed-in organization
 * @returns {Promise<Object[]>}
 */
export function listProjectEnrolments({ db, projectId }) {
  return db.project_participants.findMany({
    where: { projectId },
    include: {
      participant: { select: ENROLLED_PERSON_FIELDS },
      group: { where: { group: { projectId } }, include: { group: true } }
    },
    orderBy: { id: 'desc' }
  });
}

/** A colour for a group chip: a short, plain value, or the default. */
function chipColour(value) {
  return typeof value === 'string' && /^[#A-Za-z0-9(),.% ]{1,32}$/.test(value) ? value : '#1976d2';
}

/**
 * Creates a group in a project of the signed-in organization, with every
 * curriculum of the project that is the organization's own. Members named by the request are added only when
 * they are enrolled in that project.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {Object} params.orgContext
 * @param {unknown} params.projectId
 * @param {Object} params.newGroup - `{ groupName, chipColor, employees: [{ id }] }` as the screen sends it
 * @returns {Promise<{ projectId: number, groupId: number, skippedMembers: number }|{ error: Object }>}
 */
export async function createGroupWithMembers({ db, orgContext, projectId, newGroup }) {
  if (!projectId) return invalid('Project ID is required');

  const groupName = typeof newGroup?.groupName === 'string' ? newGroup.groupName.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 100) : '';
  if (!groupName) return invalid('Group name is required');

  const memberIds = recordIdsFrom(newGroup.employees);
  if (!memberIds) return invalid('Group members must be a list of ids');

  const project = await findOwnProject({ db, orgContext, projectId, select: { id: true } });
  if (!project) return notFound('Project not found');

  const ownMembers = await enrolmentsOfProject(db, project.id, memberIds);

  // The group, its members and its curriculums are written in one step
  const group = await db.$transaction(async tx => {
    const created = await tx.groups.create({
      data: { groupName, chipColor: chipColour(newGroup.chipColor), projectId: project.id }
    });

    if (ownMembers.length > 0) {
      await tx.group_participants.createMany({
        data: ownMembers.map(member => ({ groupId: created.id, participantId: member.id })),
        skipDuplicates: true
      });
    }

    // A new group gets every curriculum of its project that the organization has itself
    const curriculums = await tx.project_curriculums.findMany({
      where: { projectId: project.id, curriculum: scopeWhere('curriculums', ownSubOrganizationIds(orgContext)) },
      select: { curriculumId: true }
    });
    if (curriculums.length > 0) {
      await tx.group_curriculums.createMany({
        data: curriculums.map(link => ({
          groupId: created.id,
          curriculumId: link.curriculumId,
          isActive: true,
          assignedAt: new Date(),
          assignedBy: 'system'
        })),
        skipDuplicates: true
      });
    }

    return created;
  });

  return { projectId: project.id, groupId: group.id, skippedMembers: memberIds.length - ownMembers.length };
}
