// Run with: node --test tests/unit/projectMembers.test.mjs
//
// Two organizations in an in-memory stand-in for the database. Organization A
// has two projects, so "same organization, other project" is covered too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFakeDb } from './helpers/fakeRelationalDb.mjs';
import {
  MAX_LINKS_PER_REQUEST,
  addParticipantToEvent,
  addParticipantToGroup,
  addParticipantsAndGroupsToEvent,
  createGroupWithMembers,
  enrolParticipants,
  findOwnGroup,
  listProjectEnrolments,
  moveParticipantBetweenGroups,
  recordIdsFrom
} from '../../src/lib/projects/projectMembers.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ORG_A = { organizationId: 'org-a', subOrganizationIds: [1], userId: 'user-a' };

const schema = {
  projects: { events: { model: 'events', many: true, our: 'id', their: 'projectId' } },
  events: { project: { model: 'projects', our: 'projectId', their: 'id' } },
  groups: {
    project: { model: 'projects', our: 'projectId', their: 'id' },
    participants: { model: 'group_participants', many: true, our: 'id', their: 'groupId' },
    event_groups: { model: 'event_groups', many: true, our: 'id', their: 'groupId' }
  },
  group_participants: {
    participant: { model: 'project_participants', our: 'participantId', their: 'id' },
    group: { model: 'groups', our: 'groupId', their: 'id' },
    $unique: [['groupId', 'participantId']]
  },
  event_groups: {
    groups: { model: 'groups', our: 'groupId', their: 'id' },
    event: { model: 'events', our: 'eventsId', their: 'id' },
    $unique: [['eventsId', 'groupId']]
  },
  event_attendees: { enrollee: { model: 'project_participants', our: 'enrolleeId', their: 'id' }, $unique: [['eventsId', 'enrolleeId']] },
  project_curriculums: {},
  group_curriculums: { $unique: [['groupId', 'curriculumId']] },
  project_participants: {
    participant: { model: 'participants', our: 'participantId', their: 'id' },
    group: { model: 'group_participants', many: true, our: 'id', their: 'participantId' }
  },
  participants: { projects: { model: 'project_participants', many: true, our: 'id', their: 'participantId' } }
};

function setup() {
  const data = {
    projects: [
      { id: 10, sub_organizationId: 1, trainingRecipientId: 7 },
      { id: 11, sub_organizationId: 1, trainingRecipientId: null },
      { id: 90, sub_organizationId: 9, trainingRecipientId: 8 }
    ],
    events: [
      { id: 100, projectId: 10 },
      { id: 101, projectId: 10 },
      { id: 110, projectId: 11 },
      { id: 900, projectId: 90 }
    ],
    participants: [
      { id: 'p', firstName: 'Pat', lastName: 'One', email: 'pat@example.test', sub_organization: 1, deletedAt: null },
      { id: 'a-new', firstName: 'New', lastName: 'Own', email: 'new@example.test', sub_organization: 1, deletedAt: null },
      { id: 'a-back', firstName: 'Back', lastName: 'Again', email: 'back@example.test', sub_organization: 1, deletedAt: null },
      { id: 'a-deleted', firstName: 'Del', lastName: 'Eted', email: 'del@example.test', sub_organization: 1, deletedAt: new Date('2026-01-01') },
      { id: 'b-person', firstName: 'Bo', lastName: 'Other', email: 'bo@example.test', sub_organization: 9, deletedAt: null }
    ],
    project_participants: [
      { id: 1, projectId: 10, participantId: 'p1', status: 'active' },
      { id: 2, projectId: 10, participantId: 'p', status: 'active' },
      { id: 3, projectId: 10, participantId: 'p3', status: 'removed' },
      { id: 5, projectId: 11, participantId: 'p', status: 'active' },
      { id: 6, projectId: 10, participantId: 'a-back', status: 'removed' },
      { id: 9, projectId: 90, participantId: 'p', status: 'active' }
    ],
    groups: [
      { id: 20, groupName: 'A one', projectId: 10 },
      { id: 21, groupName: 'A two', projectId: 10 },
      { id: 25, groupName: 'A other project', projectId: 11 },
      { id: 29, groupName: 'B group', projectId: 90 }
    ],
    group_participants: [
      { id: 1, groupId: 20, participantId: 1 },
      { id: 2, groupId: 20, participantId: 3 },
      { id: 3, groupId: 29, participantId: 9 }
    ],
    event_groups: [
      { id: 1, eventsId: 100, groupId: 20 },
      { id: 2, eventsId: 101, groupId: 21 },
      { id: 3, eventsId: 900, groupId: 29 },
      { id: 4, eventsId: 900, groupId: 21 } // an old stray link: A's group on B's event
    ],
    event_attendees: [{ id: 1, eventsId: 100, enrolleeId: 1, attendance_status: 'present', attendanceType: 'group' }],
    project_curriculums: [
      { id: 1, projectId: 10, curriculumId: 70 },
      { id: 2, projectId: 10, curriculumId: 71 },
      { id: 3, projectId: 90, curriculumId: 79 }
    ],
    group_curriculums: []
  };
  return { db: createFakeDb(schema, data), data };
}

const attendeesOf = (data, eventsId) => data.event_attendees.filter(row => row.eventsId === eventsId).map(row => row.enrolleeId).sort();
const membersOf = (data, groupId) => data.group_participants.filter(row => row.groupId === groupId).map(row => row.participantId).sort();
/** Nothing is recorded yet of who is on a session */
const onlyPlanned = (data) => { for (const row of data.event_attendees) row.attendance_status = 'scheduled'; };
const snapshot = data => JSON.stringify([data.event_attendees, data.group_participants, data.event_groups]);

test('ids are read from ids or from objects', () => {
  assert.deepEqual(recordIdsFrom([1, '2', { id: 3 }, 1]), [1, 2, 3]);
  assert.deepEqual(recordIdsFrom(undefined), []);
  assert.deepEqual(recordIdsFrom([]), []);
  for (const bad of ['1', {}, [0], [-1], ['x'], [{ id: 'abc' }], [null], [{ id: { in: [1] } }], Array.from({ length: MAX_LINKS_PER_REQUEST + 1 }, (_, i) => i + 1)]) {
    assert.equal(recordIdsFrom(bad), null);
  }
});

test('a group is found only inside the signed-in organization', async () => {
  const { db } = setup();
  assert.deepEqual(await findOwnGroup({ db, orgContext: ORG_A, groupId: '20' }), { id: 20, groupName: 'A one', projectId: 10 });
  assert.equal(await findOwnGroup({ db, orgContext: ORG_A, groupId: 29 }), null);
  assert.equal(await findOwnGroup({ db, orgContext: {}, groupId: 20 }), null);
  assert.equal(await findOwnGroup({ db, orgContext: ORG_A, groupId: 'x' }), null);
});

test('a person enrolled in the event\'s project is added to it', async () => {
  const { db, data } = setup();
  const outcome = await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 101, participantId: '2' });
  assert.equal(outcome.error, undefined);
  assert.deepEqual(
    { ...outcome.attendee, id: undefined },
    { id: undefined, eventsId: 101, enrolleeId: 2, attendanceType: 'individual', attendance_status: 'scheduled', createdBy: 'user-a', updatedby: 'user-a' }
  );
  assert.deepEqual(attendeesOf(data, 101), [2]);
});

test('a person of another organization or another project is not added to an event', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  for (const participantId of [9, 5, 404, 'x', { id: 1 }]) {
    const outcome = await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 100, participantId });
    assert.deepEqual(outcome, { error: { status: 404, message: 'Participant not found in this project' } }, JSON.stringify(participantId));
  }
  assert.equal(snapshot(data), before);
});

test('an event of another organization takes nobody', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  assert.deepEqual(await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 900, participantId: 9 }), { error: { status: 404, message: 'Event not found' } });
  assert.deepEqual(await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 900, participantId: 1 }), { error: { status: 404, message: 'Event not found' } });
  assert.equal(snapshot(data), before);
});

test('adding to an event refuses a repeat and unknown attendance values', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  assert.equal((await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 100, participantId: 1 })).error.message, 'Participant is already added to this event');
  for (const values of [{ attendanceStatus: '<b>' }, { attendanceStatus: { $ne: null } }, { attendanceType: 'vip' }]) {
    assert.equal((await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 101, participantId: 2, ...values })).error.status, 400);
  }
  assert.equal((await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 0, participantId: 2 })).error.status, 400);
  assert.equal(snapshot(data), before);
  assert.equal((await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 101, participantId: 2, attendanceStatus: null, attendanceType: null })).attendee.attendance_status, 'scheduled');
});

test('the bulk route adds own people and groups and reports the others without writing them', async () => {
  const { db, data } = setup();
  const outcome = await addParticipantsAndGroupsToEvent({
    db,
    orgContext: ORG_A,
    eventId: 101,
    participants: [{ id: 2 }, { id: 9 }, { id: 5 }],
    groups: [{ id: 20 }, { id: 29 }, { id: 25 }, { id: 21 }]
  });
  const { results } = outcome;
  assert.deepEqual(results.addedParticipants.map(row => row.enrolleeId), [2]);
  assert.deepEqual(results.addedGroups.map(row => row.groupId), [20]);
  assert.deepEqual(results.errors, [
    { type: 'participant', id: 9, error: 'Not found in this project' },
    { type: 'participant', id: 5, error: 'Not found in this project' },
    { type: 'group', id: 29, error: 'Not found in this project' },
    { type: 'group', id: 25, error: 'Not found in this project' }
  ]);
  // Person 2 by name, person 1 through group 20; the removed member 3 is left out
  assert.deepEqual(attendeesOf(data, 101), [1, 2]);
  assert.deepEqual(data.event_groups.filter(row => row.eventsId === 101).map(row => row.groupId).sort(), [20, 21]);
});

test('the bulk route refuses another organization\'s event and lists that are not ids', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  assert.deepEqual(await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 900, participants: [{ id: 9 }], groups: [{ id: 29 }] }), { error: { status: 404, message: 'Event not found' } });
  assert.equal((await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 100, participants: [{ id: 'x' }] })).error.status, 400);
  assert.equal((await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 100, groups: 'all' })).error.status, 400);
  assert.equal((await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, participants: [] })).error.status, 400);
  assert.equal(snapshot(data), before);
  assert.deepEqual((await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 100 })).results, { addedParticipants: [], addedGroups: [], errors: [] });
});

test('a person enrolled in the group\'s project joins the group and its events', async () => {
  const { db, data } = setup();
  const outcome = await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 21, participantId: 2 });
  assert.equal(outcome.error, undefined);
  assert.deepEqual(membersOf(data, 21), [2]);
  // Group 21 is on A's event 101, and (through an old stray link) on B's event 900: only A's event is touched
  assert.deepEqual(outcome.affectedEventIds, [101]);
  assert.deepEqual(attendeesOf(data, 101), [2]);
  assert.deepEqual(attendeesOf(data, 900), []);
  assert.deepEqual(outcome.group.participants.map(member => member.participant.participant.email), ['pat@example.test']);
});

test('a person of another organization or another project does not join a group', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  for (const participantId of [9, 5, 404]) {
    assert.deepEqual(await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 20, participantId }), { error: { status: 404, message: 'Participant not found in project participants' } });
  }
  assert.deepEqual(await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 29, participantId: 9 }), { error: { status: 404, message: 'Group not found' } });
  assert.equal((await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 20, participantId: 1 })).error.message, 'Participant is already in this group');
  assert.equal(snapshot(data), before);
});

test('moving between two groups of one project keeps the events in step', async () => {
  const { db, data } = setup();
  onlyPlanned(data);
  const { result } = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20, toGroupId: 21 });
  assert.deepEqual(membersOf(data, 20), [3]);
  assert.deepEqual(membersOf(data, 21), [1]);
  assert.deepEqual(result.eventsToRemoveFrom, [100]);
  assert.deepEqual(result.eventsToAddTo, [101]);
  assert.deepEqual(attendeesOf(data, 100), []);
  assert.deepEqual(attendeesOf(data, 101), [1]);
  assert.deepEqual(attendeesOf(data, 900), []);
  assert.deepEqual([result.participantId, result.fromGroupId, result.toGroupId], [1, 20, 21]);
});

test('a move is refused across organizations, across projects, and for a person of another project', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  const move = values => moveParticipantBetweenGroups({ db, orgContext: ORG_A, ...values });
  assert.equal((await move({ participantId: 1, fromGroupId: 20, toGroupId: 29 })).error.message, 'Group not found');
  assert.equal((await move({ participantId: 9, fromGroupId: 29 })).error.message, 'Group not found');
  assert.equal((await move({ participantId: 1, fromGroupId: 20, toGroupId: 25 })).error.message, 'Group not found');
  assert.equal((await move({ participantId: 9, toGroupId: 20 })).error.message, 'Participant not found in project participants');
  assert.equal((await move({ participantId: 5, toGroupId: 20 })).error.message, 'Participant not found in project participants');
  assert.equal((await move({ participantId: 1 })).error.status, 400);
  assert.equal((await move({ fromGroupId: 20 })).error.status, 400);
  assert.equal(snapshot(data), before);
});

test('leaving a group only, and joining a group only', async () => {
  const { db, data } = setup();
  onlyPlanned(data);
  const left = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  assert.deepEqual(left.result.operations, [{ type: 'remove', groupId: 20, count: 1 }]);
  assert.deepEqual(attendeesOf(data, 100), []);
  const joined = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 2, toGroupId: 20 });
  assert.deepEqual(joined.result.eventsToAddTo, [100]);
  assert.deepEqual(attendeesOf(data, 100), [2]);
  const again = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 2, toGroupId: 20 });
  assert.deepEqual(again.result.operations, [{ type: 'add', groupId: 20, result: 'already_member' }]);
});

const enrolledIn = (data, projectId) => data.project_participants.filter(row => row.projectId === projectId).map(row => `${row.participantId}:${row.status}`).sort();

test('people of the organization are enrolled; a former one is made active again', async () => {
  const { db, data } = setup();
  const limits = [];
  const outcome = await enrolParticipants({
    db,
    orgContext: ORG_A,
    projectId: '10',
    participants: [{ id: 'a-new' }, { id: 'a-back' }, { id: 'p' }],
    checkLimit: count => { limits.push(count); return { allowed: true }; }
  });
  assert.deepEqual(outcome, { projectId: 10, created: 1, reactivated: 1, notFound: 0 });
  assert.deepEqual(limits, [1]);
  const added = data.project_participants.find(row => row.participantId === 'a-new');
  assert.deepEqual({ ...added, id: undefined }, { id: undefined, projectId: 10, participantId: 'a-new', trainingRecipientId: 7, status: 'active' });
  const back = data.project_participants.find(row => row.id === 6);
  assert.deepEqual([back.status, back.trainingRecipientId], ['active', 7]);
});

test('who is in another project already takes no new place in the plan', async () => {
  const full = () => ({ allowed: false, status: 403, body: { limit: true } });
  for (const [status, participants, isEnrolled] of [['active', ['a-new'], true], ['removed', ['a-new'], true], [null, ['a-new'], false]]) {
    const { db, data } = setup();
    if (status) data.project_participants.push({ id: 30, projectId: 11, participantId: 'a-new', status });
    const outcome = await enrolParticipants({ db, orgContext: ORG_A, projectId: 10, participants, checkLimit: full });
    assert.deepEqual([outcome.created ?? outcome.error.status, enrolledIn(data, 10).includes('a-new:active')], isEnrolled ? [1, true] : [403, false]);
  }
});

test('people of another organization, and deleted people, are not enrolled', async () => {
  const { db, data } = setup();
  const before = enrolledIn(data, 10);
  const outcome = await enrolParticipants({ db, orgContext: ORG_A, projectId: 10, participants: [{ id: 'b-person' }, { id: 'a-deleted' }, { id: 'nobody' }] });
  assert.deepEqual(outcome, { projectId: 10, created: 0, reactivated: 0, notFound: 3 });
  assert.deepEqual(enrolledIn(data, 10), before);
});

test('a project of another organization takes no enrolment and gives nothing back', async () => {
  const { db, data } = setup();
  const before = JSON.stringify(data.project_participants);
  for (const participants of [[{ id: 'b-person' }], [{ id: 'a-new' }]]) {
    assert.deepEqual(await enrolParticipants({ db, orgContext: ORG_A, projectId: 90, participants }), { error: { status: 404, message: 'Project not found' } });
  }
  assert.equal(JSON.stringify(data.project_participants), before);
});

test('enrolment refuses a bad list, a project without a training recipient, and a full plan', async () => {
  const { db, data } = setup();
  const before = JSON.stringify(data.project_participants);
  for (const participants of [undefined, [], 'a-new', [{ id: { in: ['a-new'] } }], [{ id: 'a b' }]]) {
    assert.equal((await enrolParticipants({ db, orgContext: ORG_A, projectId: 10, participants })).error.status, 400);
  }
  assert.equal((await enrolParticipants({ db, orgContext: ORG_A, projectId: 11, participants: [{ id: 'a-new' }] })).error.message, 'Cannot add participants: project must be linked to a training recipient');
  const full = await enrolParticipants({ db, orgContext: ORG_A, projectId: 10, participants: [{ id: 'a-new' }], checkLimit: () => ({ allowed: false, status: 403, body: { limit: true } }) });
  assert.deepEqual(full, { error: { status: 403, body: { limit: true } } });
  assert.equal(JSON.stringify(data.project_participants), before);
});

test('the enrolment route finds its project and people through the shared module', () => {
  const source = readFileSync(`${root}src/pages/api/projects/db-create-multiple-participants.js`, 'utf8');
  assert.match(source, /await enrolParticipants\(\{\s*db: prisma,\s*orgContext: req\.orgContext,/);
  assert.match(source, /enforceResourceLimit\(req\.orgContext\.organizationId, RESOURCES\.PARTICIPANTS, count\)/);
  assert.ok(!/prisma\.projects\./.test(source), 'the project must not be read by id alone');
  assert.ok(!/project_participants\.(create|createMany|update)\(/.test(source), 'enrolments are written by the shared module');
  assert.match(source, /const projectId = outcome\.projectId;/);
  assert.ok(source.indexOf('const projectId = outcome.projectId;') < source.indexOf('listProjectEnrolments('), 'the list is read only after the project was found');
});

test('a new group takes only members enrolled in its project', async () => {
  const { db, data } = setup();
  const outcome = await createGroupWithMembers({
    db,
    orgContext: ORG_A,
    projectId: '10',
    newGroup: { groupName: '  Team\x00 one  ', chipColor: '#ff0000', employees: [{ id: 1 }, { id: 2 }, { id: 9 }, { id: 5 }] }
  });
  assert.deepEqual({ ...outcome, groupId: undefined }, { projectId: 10, groupId: undefined, skippedMembers: 2 });
  const group = data.groups.find(row => row.id === outcome.groupId);
  assert.deepEqual([group.groupName, group.chipColor, group.projectId], ['Team one', '#ff0000', 10]);
  assert.deepEqual(membersOf(data, outcome.groupId), [1, 2]);
});

test('a group is not created in another organization\'s project, or from bad input', async () => {
  const { db, data } = setup();
  const before = JSON.stringify([data.groups, data.group_participants]);
  const create = values => createGroupWithMembers({ db, orgContext: ORG_A, projectId: 10, newGroup: { groupName: 'G' }, ...values });
  assert.deepEqual(await create({ projectId: 90 }), { error: { status: 404, message: 'Project not found' } });
  assert.equal((await create({ projectId: undefined })).error.status, 400);
  assert.equal((await create({ newGroup: { groupName: '   ' } })).error.message, 'Group name is required');
  assert.equal((await create({ newGroup: undefined })).error.message, 'Group name is required');
  assert.equal((await create({ newGroup: { groupName: 'G', employees: [{ id: 'x' }] } })).error.status, 400);
  assert.equal((await create({ newGroup: { groupName: { $ne: '' } } })).error.status, 400);
  assert.equal(JSON.stringify([data.groups, data.group_participants]), before);
  const odd = await create({ newGroup: { groupName: 'G', chipColor: 'url(javascript:alert(1));<script>' } });
  assert.equal(data.groups.find(row => row.id === odd.groupId).chipColor, '#1976d2');
});

test('the enrolment list is of one project, newest first', async () => {
  const { db } = setup();
  const list = await listProjectEnrolments({ db, projectId: 10 });
  assert.deepEqual(list.map(row => row.id), [6, 3, 2, 1]);
  assert.ok(list.every(row => row.projectId === 10));
});

test('the enrolment list asks only for the fields a list needs', async () => {
  let asked;
  const db = { project_participants: { findMany: async query => { asked = query; return []; } } };
  await listProjectEnrolments({ db, projectId: 10 });
  assert.deepEqual(asked.where, { projectId: 10 });
  const fields = Object.keys(asked.include.participant.select);
  for (const hidden of ['credentials', 'profilePrefs', 'notes', 'toolAccesses']) {
    assert.ok(!fields.includes(hidden), `${hidden} must not be returned`);
  }
  assert.ok(fields.includes('email') && fields.includes('firstName'));
  assert.deepEqual(asked.include.group.where, { group: { projectId: 10 } });
});

test('the group and enrolment routes use the shared module', () => {
  const group = readFileSync(`${root}src/pages/api/projects/add-group.js`, 'utf8');
  assert.match(group, /await createGroupWithMembers\(\{\s*db: req\.db,\s*orgContext: req\.orgContext,/);
  assert.ok(!/\.groups\.create\(|group_participants\.createMany\(|group_curriculums\.createMany\(/.test(group), 'the group, its members and its curriculums are written by the shared module');
  assert.ok(!/parseInt\(/.test(group));
  assert.match(group, /where: \{ participant: \{ projectId, status: \{ not: 'removed' \} \} \},/);
  const enrol = readFileSync(`${root}src/pages/api/projects/db-create-multiple-participants.js`, 'utf8');
  assert.match(enrol, /await listProjectEnrolments\(\{ db: prisma, projectId \}\);/);
  assert.ok(!/prisma\.project_participants\./.test(enrol), 'the list is read by the shared module');
});

test('a person removed from the project is not put on an event, in a group, or in a new group', async () => {
  const { db, data } = setup();
  const before = snapshot(data);
  // Enrolment 3 is in project 10 with status "removed"
  assert.deepEqual(await addParticipantToEvent({ db, orgContext: ORG_A, eventId: 101, participantId: 3 }), { error: { status: 404, message: 'Participant not found in this project' } });
  assert.deepEqual(await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 21, participantId: 3 }), { error: { status: 404, message: 'Participant not found in project participants' } });
  assert.equal((await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 3, toGroupId: 21 })).error.status, 404);
  assert.equal((await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 3, fromGroupId: 20, toGroupId: 21 })).error.status, 404);
  const bulk = await addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 101, participants: [{ id: 3 }] });
  assert.deepEqual(bulk.results, { addedParticipants: [], addedGroups: [], errors: [{ type: 'participant', id: 3, error: 'Not found in this project' }] });
  assert.equal(snapshot(data), before);

  const created = await createGroupWithMembers({ db, orgContext: ORG_A, projectId: 10, newGroup: { groupName: 'G', employees: [{ id: 3 }, { id: 2 }] } });
  assert.equal(created.skippedMembers, 1);
  assert.deepEqual(membersOf(data, created.groupId), [2]);
});

test('a removed person can still be taken out of a group', async () => {
  const { db, data } = setup();
  // Enrolment 3 (removed) is a member of group 20
  const { result } = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 3, fromGroupId: 20 });
  assert.deepEqual(result.operations, [{ type: 'remove', groupId: 20, count: 1 }]);
  assert.deepEqual(membersOf(data, 20), [1]);
});

test('taking someone out of a group they are not in leaves their attendance alone', async () => {
  const { db, data } = setup();
  // Enrolment 2 is not in group 20; they attend event 100 (which has group 20) and are marked present
  data.event_attendees.push({ id: 2, eventsId: 100, enrolleeId: 2, attendance_status: 'present', attendanceType: 'group' });
  const before = JSON.stringify(data.event_attendees);
  const { result } = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 2, fromGroupId: 20 });
  assert.deepEqual(result.operations, [{ type: 'remove', groupId: 20, count: 0 }]);
  assert.deepEqual(result.eventsToRemoveFrom, []);
  assert.equal(JSON.stringify(data.event_attendees), before);
});

test('leaving a group takes off a session who came with the group; a person added on their own stays', async () => {
  const { db, data } = setup();
  onlyPlanned(data);
  // Enrolment 1 is in group 20 and is planned for event 100 through the group: that row goes
  const first = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  assert.deepEqual(first.result.eventsToRemoveFrom, [100]);
  assert.deepEqual(attendeesOf(data, 100), []);

  // Put them back in the group, but on the event as an individual: that row stays
  data.group_participants.push({ id: 50, groupId: 20, participantId: 1 });
  data.event_attendees.push({ id: 51, eventsId: 100, enrolleeId: 1, attendance_status: 'scheduled', attendanceType: 'individual' });
  const second = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  assert.deepEqual(second.result.operations, [{ type: 'remove', groupId: 20, count: 1 }]);
  assert.deepEqual(second.result.eventsToRemoveFrom, []);
  assert.deepEqual(attendeesOf(data, 100), [1]);
  assert.equal(data.event_attendees.find(row => row.id === 51).attendance_status, 'scheduled');
});

test('joining a group keeps the attendance already recorded on its events', async () => {
  const { db, data } = setup();
  // Enrolment 2 is on event 100 as an individual and marked absent; group 20 is on event 100
  data.event_attendees.push({ id: 60, eventsId: 100, enrolleeId: 2, attendance_status: 'absent', attendanceType: 'individual' });
  const outcome = await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 20, participantId: 2 });
  assert.deepEqual(outcome.affectedEventIds, [100]);
  const row = data.event_attendees.find(entry => entry.id === 60);
  assert.deepEqual([row.attendance_status, row.attendanceType], ['absent', 'individual']);
  assert.equal(data.event_attendees.filter(entry => entry.eventsId === 100 && entry.enrolleeId === 2).length, 1);

  // The same through a move: enrolment 1 is marked present on event 100; moving them out and back in keeps it
  const first = data.event_attendees.find(entry => entry.id === 1);
  first.attendanceType = 'individual';
  await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, toGroupId: 20 });
  assert.equal(data.event_attendees.find(entry => entry.id === 1).attendance_status, 'present');
});

test('a new group gets the curriculums of its own project', async () => {
  const { db, data } = setup();
  const outcome = await createGroupWithMembers({ db, orgContext: ORG_A, projectId: 10, newGroup: { groupName: 'G', employees: [{ id: 1 }] } });
  const links = data.group_curriculums.filter(link => link.groupId === outcome.groupId);
  assert.deepEqual(links.map(link => link.curriculumId).sort(), [70, 71]);
  assert.ok(links.every(link => link.isActive === true && link.assignedBy === 'system' && link.assignedAt instanceof Date));
});

test('when a later write fails, nothing of the step is kept', async () => {
  const fail = () => { throw Object.assign(new Error('connection lost'), { code: 'P1001' }); };

  // Joining a group: the membership is not kept when the events cannot be written
  let { db, data } = setup();
  db.event_attendees.createMany = fail;
  let before = snapshot(data);
  await assert.rejects(addParticipantToGroup({ db, orgContext: ORG_A, groupId: 21, participantId: 2 }));
  assert.equal(snapshot(data), before);

  // A new group: neither the group nor its members are kept when the curriculums cannot be written
  ({ db, data } = setup());
  db.group_curriculums.createMany = fail;
  before = JSON.stringify([data.groups, data.group_participants, data.group_curriculums]);
  await assert.rejects(createGroupWithMembers({ db, orgContext: ORG_A, projectId: 10, newGroup: { groupName: 'G', employees: [{ id: 1 }] } }));
  assert.equal(JSON.stringify([data.groups, data.group_participants, data.group_curriculums]), before);

  // The bulk route: people and groups already written are not kept when the members cannot be written
  ({ db, data } = setup());
  db.event_attendees.createMany = fail;
  before = snapshot(data);
  await assert.rejects(addParticipantsAndGroupsToEvent({ db, orgContext: ORG_A, eventId: 101, participants: [{ id: 2 }], groups: [{ id: 20 }] }));
  assert.equal(snapshot(data), before);
});

test('the answer after joining a group shows only members enrolled in the project', async () => {
  const { db, data } = setup();
  // planted: an enrolment of another organization's project as a member of group 21
  data.group_participants.push({ id: 70, groupId: 21, participantId: 9 });
  const outcome = await addParticipantToGroup({ db, orgContext: ORG_A, groupId: 21, participantId: 2 });
  assert.deepEqual(outcome.group.participants.map(member => member.participantId), [2]);
});

test('a group of another project does not keep someone on an event when they leave a group', async () => {
  const { db, data } = setup();
  onlyPlanned(data);
  // planted: group 29 (another organization's project) is linked to event 100 and holds enrolment 1
  data.event_groups.push({ id: 80, eventsId: 100, groupId: 29 });
  data.group_participants.push({ id: 81, groupId: 29, participantId: 1 });
  const { result } = await moveParticipantBetweenGroups({ db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  assert.deepEqual(result.eventsToRemoveFrom, [100]);
  assert.deepEqual(attendeesOf(data, 100), []);

  // a second group of the SAME project on the event does keep them
  const again = setup();
  onlyPlanned(again.data);
  again.data.event_groups.push({ id: 82, eventsId: 100, groupId: 21 });
  again.data.group_participants.push({ id: 83, groupId: 21, participantId: 1 });
  const kept = await moveParticipantBetweenGroups({ db: again.db, orgContext: ORG_A, participantId: 1, fromGroupId: 20 });
  assert.deepEqual(kept.result.eventsToRemoveFrom, []);
  assert.deepEqual(attendeesOf(again.data, 100), [1]);
});

test('the enrolment list shows only memberships in groups of the project', async () => {
  const { db, data } = setup();
  // planted: enrolment 1 (project 10) as a member of another organization's group 29
  data.group_participants.push({ id: 90, groupId: 29, participantId: 1 });
  const list = await listProjectEnrolments({ db, projectId: 10 });
  const first = list.find(row => row.id === 1);
  assert.deepEqual(first.group.map(membership => membership.group.groupName), ['A one']);
});

test('the four routes do their work through the shared module', () => {
  const routes = {
    'addEventParticipant.js': 'addParticipantToEvent',
    'add-participant-to-group.js': 'addParticipantToGroup',
    'addEventParticipantsAndGroups.js': 'addParticipantsAndGroupsToEvent',
    'move-participant-between-groups.js': 'moveParticipantBetweenGroups'
  };
  for (const [name, call] of Object.entries(routes)) {
    const source = readFileSync(`${root}src/pages/api/projects/${name}`, 'utf8');
    assert.match(source, new RegExp(`await ${call}\\(\\{\\s*db: (prisma|req\\.db),\\s*orgContext: req\\.orgContext,`), `${name} should call ${call}`);
    assert.ok(!/(prisma|req\.db)\.[a-z_]+\./.test(source), `${name} must not read or write tables itself`);
    assert.ok(!/parseInt\(/.test(source), `${name} must not turn request values into ids itself`);
    assert.ok(!/error\.message/.test(source.replace(/outcome\.error\.message/g, '')), `${name} must not send internal error text`);
  }
});
