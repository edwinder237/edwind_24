// Run with: node --test tests/unit/sessionFields.test.mjs
// The routes that put people and groups on a session, take them off and mark their attendance say what they accept.
// Here: what the buttons and windows really send is saved, a refusal says what is wrong, and what is recorded of
// somebody at a session stays there when they go to another one or aren't needed for the course.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const RED = 1;
const [ANN, BEN, CAS, GONE] = [501, 502, 503, 504];
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 11, title: 'Next', sub_organizationId: 1 }, { id: 90, title: 'Of another', sub_organizationId: 9 }],
    courses: [{ id: 40, title: 'Course', sub_organizationId: 1 }],
    events: [1, 2, 3].map((id) => ({ id, title: `Session ${id}`, projectId: 10, courseId: 40 })).concat({ id: 4, title: 'Lunch', projectId: 10 }, { id: 91, title: 'Foreign', projectId: 90, courseId: 40 }),
    groups: [{ id: RED, groupName: 'Red', projectId: 10 }, { id: 8, groupName: 'Of the next project', projectId: 11 }, { id: 9, groupName: 'Foreign', projectId: 90 }],
    participants: [ANN, BEN, CAS, GONE].map((id) => ({ id: `p-${id}`, firstName: 'P', lastName: `${id}`, sub_organization: 1 })),
    project_participants: [ANN, BEN, CAS].map((id) => ({ id, projectId: 10, participantId: `p-${id}`, status: 'active' })).concat({ id: GONE, projectId: 10, participantId: `p-${GONE}`, status: 'removed' }, { id: 591, projectId: 90, participantId: 'p-9', status: 'active' }),
    group_participants: [{ id: 1, groupId: RED, participantId: ANN }, { id: 2, groupId: RED, participantId: BEN }],
    event_groups: [],
    event_attendees: [[1, ANN, 'present'], [2, BEN, 'scheduled']].map(([id, enrolleeId, attendance_status]) => ({ id, eventsId: 1, enrolleeId, attendance_status, attendanceType: 'group' }))
  });
});

const NAMES = ['addEventParticipant', 'addEventParticipantsAndGroups', 'addEventGroup', 'removeEventGroup', 'removeEventParticipant', 'updateAttendanceStatus', 'move-participant-between-events', 'markParticipantNotNeeded'];
const routes = Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, (await import(new URL(`../../src/pages/api/projects/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = (name, body) => callRoute(routes[name], 'POST', { orgContext, body: JSON.parse(JSON.stringify(body)) });
const done = async (name, body) => {
  const { statusCode, body: answer } = await send(name, body);
  assert.ok(statusCode < 300, `${name}: ${statusCode} ${JSON.stringify(answer)}`);
  return answer;
};
/** Who is on a session, and as what */
const places = (session) => Object.fromEntries(store.tables.event_attendees.filter(({ eventsId }) => eventsId === session).map((one) => [one.enrolleeId, `${one.attendance_status} ${one.attendanceType}`]));
const groupsOn = (session) => store.tables.event_groups.filter(({ eventsId }) => eventsId === session).map(({ groupId }) => groupId);

// A person as the windows have them in their lists, with everything around the number
const chosen = (id) => ({ id, status: 'active', participant: { id: `p-${id}`, firstName: 'P', lastName: `${id}`, email: `p${id}@example.test`, role: { id: 7, title: 'Technician' } } });
const red = { id: RED, groupName: 'Red', chipColor: '#111111', participants: [{ id: 1, participant: chosen(ANN) }], group_curriculums: [] };

// ---------- what the screens send ----------

test('one person onto a session: from the card, the window and the course list', async () => {
  await done('addEventParticipant', { eventId: 2, participantId: ANN }); // the card in the timeline
  await done('addEventParticipant', { eventId: '2', participantId: BEN, attendance_status: 'scheduled' });
  const { attendee } = await done('addEventParticipant', { eventId: 2, participantId: String(CAS), attendance_status: 'late', attendanceType: 'group' });
  assert.deepEqual(places(2), { [ANN]: 'scheduled individual', [BEN]: 'scheduled individual', [CAS]: 'late group' });
  assert.deepEqual([attendee.enrolleeId, attendee.createdBy], [CAS, 'user_a']);
});

test('people and groups together: whole records, numbers, or one of the two lists alone', async () => {
  const { data } = await done('addEventParticipantsAndGroups', { eventId: 2, participants: [chosen(CAS), chosen(CAS)], groups: [red], projectId: 10 });
  assert.deepEqual(places(2), { [CAS]: 'scheduled individual', [ANN]: 'scheduled group', [BEN]: 'scheduled group' });
  assert.deepEqual([groupsOn(2), data.addedParticipants.length, data.addedGroups.length, data.errors], [[RED], 1, 1, []]);
  assert.deepEqual([...new Set(store.tables.event_attendees.filter(({ eventsId }) => eventsId === 2).flatMap(({ createdBy, updatedby }) => [createdBy, updatedby]))], ['user_a']);
  await done('addEventParticipantsAndGroups', { eventId: 3, participants: [ANN, String(BEN)], groups: [] });
  await done('addEventParticipantsAndGroups', { eventId: 4, groups: [String(RED)], participants: null });
  assert.deepEqual([places(3), groupsOn(3), places(4), groupsOn(4)], [{ [ANN]: 'scheduled individual', [BEN]: 'scheduled individual' }, [], { [ANN]: 'scheduled group', [BEN]: 'scheduled group' }, [RED]]);
});

test('a group onto a session and off it', async () => {
  const added = await done('addEventGroup', { eventId: 1, groupId: RED, projectId: 10 });
  assert.deepEqual([added.eventGroup.eventsId, added.eventGroup.groupId, groupsOn(1)], [1, RED, [RED]]);
  assert.deepEqual(Object.keys(places(1)), [String(ANN), String(BEN)], 'nobody twice');
  await done('addEventGroup', { eventId: '2', groupId: String(RED) });
  assert.deepEqual(places(2), { [ANN]: 'scheduled group', [BEN]: 'scheduled group' });
  await done('removeEventGroup', { eventId: '2', groupId: RED });
  assert.deepEqual([places(2), groupsOn(2), groupsOn(1)], [{}, [], [RED]]);
});

test('a group comes onto a session with its people, or not at all', async () => {
  const steps = stepsOfTransactions(store.db);
  await done('addEventGroup', { eventId: 2, groupId: RED });
  assert.equal(steps.length, 1);
  assert.deepEqual(store.writes.map(({ model }) => model).sort(), ['event_attendees', 'event_groups']);
  store.writes.length = 0;
  store.db.event_attendees.createMany = async () => { throw new Error('the database stopped'); };
  await assert.rejects(send('addEventGroup', { eventId: 3, groupId: RED }), /the database stopped/);
  assert.deepEqual([groupsOn(3), places(3)], [[], {}], 'so it can be added again');
});

test('attendance, and one person off a session', async () => {
  for (const attendance_status of ['present', 'absent', 'late', 'not_needed', 'scheduled']) {
    await done('updateAttendanceStatus', { eventId: 1, participantId: BEN, attendance_status });
    assert.deepEqual(places(1)[BEN].split(' ')[0], attendance_status);
  }
  await done('updateAttendanceStatus', { eventId: '1', participantId: String(BEN), attendance_status: 'late' });
  assert.deepEqual(Object.values(places(1)).map((one) => one.split(' ')[0]), ['present', 'late']);
  await done('removeEventParticipant', { eventId: '1', participantId: String(ANN) }); // whoever takes one person off means it
  assert.deepEqual(Object.keys(places(1)), [String(BEN)]);
});

// ---------- what is recorded stays ----------

const move = (participantId, fromEventId, toEventId) => done('move-participant-between-events', { participantId, fromEventId, toEventId, projectId: 10 });

test('a planned place moves to the other session', async () => {
  const { message, data } = await move(BEN, 1, 2);
  assert.deepEqual([places(1), places(2)], [{ [ANN]: 'present group' }, { [BEN]: 'scheduled individual' }]);
  assert.deepEqual([message, data.recordedStays], ['Participant moved from "Session 1" to "Session 2"', false]);
});

test('what is recorded stays at the first session, and the answer says so', async () => {
  for (const status of ['present', 'late', 'absent', 'not_needed']) {
    Object.assign(store.tables.event_attendees[0], { attendance_status: status });
    store.tables.event_attendees.length = 2;
    const { message, data } = await move(ANN, 1, 2);
    assert.deepEqual([places(1)[ANN], places(2)], [`${status} group`, { [ANN]: 'scheduled individual' }], status);
    assert.deepEqual([message, data.recordedStays], ['Participant added to "Session 2". What is recorded at "Session 1" stays', true]);
  }
});

test('a move to a session that they are on already, from nowhere, and from a session that they were never on', async () => {
  const both = await move(ANN, 1, 2).then(() => move(ANN, 1, 2));
  assert.deepEqual([both.message, both.data.recordedStays], ['Participant is already on "Session 2". What is recorded at "Session 1" stays', true]);
  assert.equal((await move(BEN, 1, 2).then(() => move(BEN, 1, 2))).message, 'Participant moved from "Session 1" to "Session 2"');
  assert.deepEqual(places(2), { [ANN]: 'scheduled individual', [BEN]: 'scheduled individual' }, 'nobody twice');
  for (const fromEventId of [undefined, null]) assert.equal((await move(CAS, fromEventId, 3)).message.split(' "')[0], fromEventId === undefined ? 'Participant added to' : 'Participant is already on');
  assert.deepEqual(places(3), { [CAS]: 'scheduled individual' });
});

test('not needed for a course: on all its sessions, but what is recorded stays', async () => {
  const course = (action, enrolleeId) => done('markParticipantNotNeeded', { courseId: 40, enrolleeId, projectId: 10, ...(action && { action }) });
  const all = (who) => [1, 2, 3, 4].map((session) => places(session)[who]);
  const steps = stepsOfTransactions(store.db);
  assert.equal((await course('mark', ANN)).eventsUpdated, 2);
  assert.equal(steps.length, 1, 'in one step');
  assert.deepEqual(all(ANN), ['present group', 'not_needed individual', 'not_needed individual', undefined]);
  assert.equal((await course(undefined, BEN)).eventsUpdated, 3);
  assert.deepEqual(all(BEN), ['not_needed group', 'not_needed individual', 'not_needed individual', undefined]);
  assert.equal((await course('mark', BEN)).eventsUpdated, 0, 'again: nothing to change');
  assert.deepEqual(all(ANN), ['present group', 'not_needed individual', 'not_needed individual', undefined], 'nobody else');
  await course('unmark', ANN);
  assert.deepEqual([all(ANN), all(BEN)[0]], [['present group', undefined, undefined, undefined], 'not_needed group']);
  assert.deepEqual(store.tables.event_attendees.find((one) => one.enrolleeId === BEN && one.eventsId === 2).createdBy, 'user_a');
});

// ---------- refused ----------

const [EVENT, PERSON, GROUP, COURSE, PROJECT] = ['event', 'participant', 'group', 'course', 'project'].map((one) => `The ${one}'s number`);
const ATTENDANCE = "The attendance isn't one of: scheduled, present, absent, late, not_needed";
const IN_FULL = {
  addEventParticipant: { eventId: 2, participantId: ANN },
  addEventParticipantsAndGroups: { eventId: 2, participants: [ANN], groups: [RED] },
  addEventGroup: { eventId: 2, groupId: RED },
  removeEventGroup: { eventId: 1, groupId: RED },
  removeEventParticipant: { eventId: 1, participantId: ANN },
  updateAttendanceStatus: { eventId: 1, participantId: ANN, attendance_status: 'late' },
  'move-participant-between-events': { participantId: ANN, fromEventId: 1, toEventId: 2, projectId: 10 },
  markParticipantNotNeeded: { courseId: 40, enrolleeId: ANN, projectId: 10 }
};
const NUMBERS = {
  addEventParticipant: { eventId: EVENT, participantId: PERSON },
  addEventParticipantsAndGroups: { eventId: EVENT },
  addEventGroup: { eventId: EVENT, groupId: GROUP },
  removeEventGroup: { eventId: EVENT, groupId: GROUP },
  removeEventParticipant: { eventId: EVENT, participantId: PERSON },
  updateAttendanceStatus: { eventId: EVENT, participantId: PERSON },
  'move-participant-between-events': { participantId: PERSON, toEventId: 'The number of the event to go to', projectId: PROJECT },
  markParticipantNotNeeded: { courseId: COURSE, enrolleeId: PERSON, projectId: PROJECT }
};
const refused = async (name, body) => {
  const before = structuredClone(store.tables);
  const reads = store.read.length;
  const { statusCode, body: answer } = await send(name, body);
  assert.deepEqual([statusCode, store.tables, store.read.length], [400, before, reads], `${name}: ${JSON.stringify(body)} ${JSON.stringify(answer)}`);
  return answer.details.fields;
};

for (const [name, numbers] of Object.entries(NUMBERS)) {
  test(`${name}: a number that is missing or isn't one is refused by its name, before anything is read`, async () => {
    for (const [field, what] of Object.entries(numbers)) {
      for (const value of [undefined, null, '']) assert.deepEqual(await refused(name, { ...IN_FULL[name], [field]: value }), { [field]: `${what} is missing` });
      for (const value of ['made-up', 0, -1, 1.5, true, '12abc', [501], { id: 501 }, 'p-501']) assert.deepEqual(await refused(name, { ...IN_FULL[name], [field]: value }), { [field]: `${what} isn't a number` }, JSON.stringify(value));
      assert.deepEqual(await refused(name, { ...IN_FULL[name], [field]: 2 ** 31 }), { [field]: `${what} is too large` });
    }
    assert.deepEqual(await refused(name, {}), Object.fromEntries([...Object.entries(numbers).map(([field, what]) => [field, `${what} is missing`]), ...(name === 'updateAttendanceStatus' ? [['attendance_status', 'The attendance is missing']] : [])]));
  });
}

test('everything else that is refused, and what it says', async () => {
  const many = Array.from({ length: 501 }, (_, i) => i + 1);
  for (const [name, wrong, says] of [
    ['addEventParticipant', { attendance_status: 'here' }, { attendance_status: ATTENDANCE }],
    ['addEventParticipant', { attendanceType: 'alone' }, { attendanceType: "The way the person was added isn't one of: individual, group" }],
    ['updateAttendanceStatus', { attendance_status: 'here' }, { attendance_status: ATTENDANCE }],
    ['updateAttendanceStatus', { attendance_status: undefined, status: 'late' }, { attendance_status: 'The attendance is missing' }],
    ['markParticipantNotNeeded', { action: 'forget' }, { action: "The action isn't one of: mark, unmark" }],
    ['move-participant-between-events', { fromEventId: 'first' }, { fromEventId: "The number of the event to leave isn't a number" }],
    ['addEventParticipantsAndGroups', { participants: '501' }, { participants: "The list of participants can't be read" }],
    ['addEventParticipantsAndGroups', { participants: [chosen(ANN), chosen('p-501')] }, { participants: "The list of participants can't be read: a participant's number isn't a number" }],
    ['addEventParticipantsAndGroups', { groups: [{ groupName: 'Red' }] }, { groups: "The list of groups can't be read: a group's number isn't a number" }],
    ['addEventParticipantsAndGroups', { participants: many, groups: many }, { participants: 'The list of participants has more than 500 in it', groups: 'The list of groups has more than 500 in it' }]
  ]) assert.deepEqual(await refused(name, { ...IN_FULL[name], ...wrong }), says, JSON.stringify(says));
});

test('not there, of another project, or gone: nothing is changed', async () => {
  const before = structuredClone(store.tables);
  for (const [name, wrong, statusCode, says] of [
    ['addEventParticipant', { participantId: GONE }, 404, 'Participant not found in this project'],
    ['addEventParticipant', { eventId: 1 }, 400, 'Participant is already added to this event'],
    ['addEventGroup', { eventId: 91 }, 404, 'Event not found'],
    ['addEventGroup', { groupId: 8 }, 404, 'Group not found in this project'],
    ['addEventGroup', { groupId: 99 }, 404, 'Group not found in this project'],
    ['removeEventGroup', {}, 404, 'Group is not assigned to this event'],
    ['removeEventParticipant', { participantId: CAS }, 404, 'Participant not found in this event'],
    ['removeEventParticipant', { eventId: 91, participantId: 591 }, 404, 'Event not found'],
    ['updateAttendanceStatus', { participantId: CAS }, 404, 'Attendee not found for this event'],
    ['move-participant-between-events', { participantId: GONE }, 404, 'Participant not found'],
    ['move-participant-between-events', { participantId: 591 }, 404, 'Participant not found'],
    ['move-participant-between-events', { toEventId: 91 }, 404, 'Event not found'],
    ['markParticipantNotNeeded', { enrolleeId: GONE }, 404, 'Participant not found in this project'],
    ['markParticipantNotNeeded', { projectId: 90, enrolleeId: 591 }, 404, 'Project not found'],
    ['markParticipantNotNeeded', { courseId: 41 }, 404, 'No events found for this course in the project']
  ]) {
    const { statusCode: status, body } = await send(name, { ...IN_FULL[name], ...wrong });
    assert.deepEqual([status, body.message ?? body.error, store.tables], [statusCode, says, before], `${name} ${JSON.stringify(wrong)}`);
  }
  await done('addEventGroup', IN_FULL.addEventGroup);
  const { statusCode, body } = await send('addEventGroup', IN_FULL.addEventGroup);
  assert.deepEqual([statusCode, body.message ?? body.error, groupsOn(2)], [400, 'Group is already added to this event', [RED]]);
});
