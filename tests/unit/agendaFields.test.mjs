// Run with: node --test tests/unit/agendaFields.test.mjs
// The project agenda sends only the fields its screens read (issue #230): the query cache, the
// agenda store and the events and groups stores, with every copy, export and request sent back.
// A field added later shows up here first. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT, SHIFT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const agendaRoute = (await import('../../src/pages/api/projects/fetchProjectAgenda.js')).default;
const updateRoute = (await import('../../src/pages/api/calendar/db-update-event.js')).default;

function made() {
  const data = twoOrganizations();
  const words = 'A made-up text.';
  Object.assign(data.events[0], { description: words, eventType: 'course', color: '#123456', backgroundColor: '#123456', borderColor: '#123456', textColor: '#ffffff', editable: true, eventStatus: 'confirmed', extendedProps: { notes: words }, deliveryMode: 'in_person', supportActivityId: data.supportActivities[0].id });
  Object.assign(data.participants[0], { tag: 'made-up tag', participantType: 'employee', profileImg: 'https://example.test/p.png', notes: words });
  Object.assign(data.instructors[0], { expertise: ['made-up'], profileImage: 'https://example.test/i.png', instructorType: 'main' });
  data.event_attendees[0].attendanceType = 'group';
  return data;
}

async function agenda() {
  store = createSchemaDb(made());
  const res = await callRoute(agendaRoute, 'POST', { body: { projectId: 1301 }, orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  return res.body.data;
}

const keys = (record) => Object.keys(record).sort();
const sorted = (list) => [...list].sort();

test('each part of the agenda has exactly the fields its screens read', async () => {
  const data = await agenda();
  const [event] = data.events.filter((row) => row.event_attendees.length);
  assert.deepEqual(keys(event), sorted(['id', 'title', 'description', 'eventType', 'projectId', 'courseId', 'supportActivityId', 'start', 'end', 'allDay', 'color', 'backgroundColor', 'borderColor', 'extendedProps', 'timezone', 'deliveryMode', 'meetingLink', 'roomId', 'course', 'event_attendees', 'event_groups', 'event_instructors', 'room']));
  assert.deepEqual(keys(event.course), sorted(['id', 'title', 'courseCategory', 'code', 'version', 'modules', 'course_participant_roles']));
  assert.deepEqual(keys(event.course.modules[0]), ['activities', 'id', 'title']);
  assert.deepEqual(keys(event.course.modules[0].activities[0]), sorted(['id', 'title', 'summary', 'duration', 'activityType', 'contentUrl']));
  assert.deepEqual(keys(event.course.course_participant_roles[0]), ['isRequired', 'role']);
  assert.deepEqual(keys(event.course.course_participant_roles[0].role), ['id']);
  assert.deepEqual(keys(event.room), ['location', 'name']);
  const [attendee] = event.event_attendees;
  assert.deepEqual(keys(attendee), sorted(['id', 'enrolleeId', 'attendance_status', 'enrollee']));
  assert.deepEqual(keys(attendee.enrollee), ['id', 'participant']);
  assert.deepEqual(keys(attendee.enrollee.participant), sorted(['id', 'firstName', 'lastName', 'role']));
  assert.deepEqual(keys(attendee.enrollee.participant.role), ['title']);
  assert.deepEqual(keys(event.event_groups[0]), ['groupId', 'groups']);
  assert.deepEqual(keys(event.event_groups[0].groups), sorted(['id', 'groupName', 'chipColor']));
  assert.deepEqual(keys(event.event_instructors[0]), ['instructor']);
  assert.deepEqual(keys(event.event_instructors[0].instructor), sorted(['id', 'firstName', 'lastName', 'email']));

  const group = data.groups.find((row) => row.participants.length);
  assert.deepEqual(keys(group), sorted(['id', 'projectId', 'groupName', 'chipColor', 'participants', 'group_curriculums']));
  assert.deepEqual(keys(group.participants[0]), ['id', 'participant']);
  assert.deepEqual(keys(group.participants[0].participant), ['id', 'participant']);
  assert.deepEqual(keys(group.participants[0].participant.participant), sorted(['id', 'firstName', 'lastName', 'role']));
  assert.deepEqual(keys(group.group_curriculums[0]), ['curriculum', 'isActive']);
  assert.deepEqual(keys(group.group_curriculums[0].curriculum), sorted(['id', 'title', 'description', 'curriculum_courses']));
  assert.deepEqual(keys(group.group_curriculums[0].curriculum.curriculum_courses[0]), ['course', 'courseId']);
  assert.deepEqual(keys(group.group_curriculums[0].curriculum.curriculum_courses[0].course), ['id', 'title']);

  assert.deepEqual(keys(data.participants[0]), ['id', 'participant']);
  assert.deepEqual(keys(data.participants[0].participant), sorted(['id', 'firstName', 'lastName', 'email', 'participantStatus', 'tag', 'role']));
  assert.deepEqual(keys(data.participants[0].participant.role), ['id', 'title']);
  const [projectCurriculum] = data.curriculums;
  assert.deepEqual(keys(projectCurriculum), ['curriculum']);
  assert.deepEqual(keys(projectCurriculum.curriculum), sorted(['id', 'title', 'curriculum_courses']));
  assert.deepEqual(keys(projectCurriculum.curriculum.curriculum_courses[0].course), sorted(['id', 'title', 'version', 'course_participant_roles']));
  assert.deepEqual(keys(data.instructors[0]), ['instructor', 'instructorType']);
  assert.deepEqual(keys(data.instructors[0].instructor), sorted(['id', 'firstName', 'lastName', 'email']));
  assert.deepEqual(keys(data.rooms[0]), sorted(['id', 'name', 'location', 'capacity']));
  // The small parts are as before
  assert.deepEqual(keys(data), sorted(['projectInfo', 'events', 'groups', 'participants', 'curriculums', 'instructors', 'rooms', 'metrics', 'timestamp']));
  assert.deepEqual(keys(data.projectInfo), sorted(['id', 'title', 'projectStatus', 'startDate', 'endDate', 'trainingRecipientId']));
});

test('no field the screens never read, and no owner field, anywhere in the answer', async () => {
  // An event's free-form extendedProps (its notes, for the daily notes) is the event's own: not looked into
  const data = await agenda();
  const text = JSON.stringify({ ...data, events: data.events.map(({ extendedProps, ...event }) => event) });
  for (const field of ['phone', 'expertise', 'profileImage', 'profileImg', 'participantType', 'notes', 'training_recipient', 'sub_organization', 'sub_organizationId', 'supportActivity', 'textColor', 'editable', 'eventStatus', 'attendanceType', 'moduleOrder', 'ActivityOrder', 'roomType']) {
    assert.ok(!text.includes(`"${field}":`), field);
  }
});

test('an email is sent only where a screen uses it: the project\'s people and its instructors', async () => {
  const data = await agenda();
  const found = [];
  (function walk(value, path) {
    if (Array.isArray(value)) value.forEach((item) => walk(item, `${path}[]`));
    else if (value && typeof value === 'object') for (const [field, inner] of Object.entries(value)) field === 'email' ? found.push(path) : walk(inner, `${path}.${field}`);
  })(data, 'data');
  assert.deepEqual([...new Set(found)].sort(), ['data.events[].event_instructors[].instructor', 'data.instructors[].instructor', 'data.participants[].participant']);
});

test('an agenda event sent back whole leaves every field it does not carry as it was', async () => {
  const data = await agenda();
  const event = data.events.find((row) => row.event_attendees.length);
  const before = structuredClone(store.tables.events.find((row) => row.id === event.id));
  // As the event card and the calendar do: the stored event, spread, with one change
  const res = await callRoute(updateRoute, 'POST', { body: { eventId: event.id, event: { ...JSON.parse(JSON.stringify(event)), title: 'Moved' } }, orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  const after = store.tables.events.find((row) => row.id === event.id);
  assert.equal(after.title, 'Moved');
  for (const field of ['textColor', 'editable', 'eventStatus', 'courseId', 'supportActivityId', 'roomId', 'description', 'deliveryMode']) assert.deepEqual(after[field], before[field], field);
  // The instructor and the groups are changed only when the request names them
  assert.equal(store.tables.event_instructors.filter((row) => row.eventId === event.id).length, 1);
  assert.equal(store.tables.event_groups.filter((row) => row.eventsId === event.id).length, 1);
});

// Removed people are left out in code, not by a filter on the joined enrolment (issue #230): such a
// filter lets PostgreSQL pick, after a statement's fifth run on a connection, a plan that walks
// every enrolment of every organization (0.3 ms became up to 570 ms on a big made-up customer).
test('the query reads attendees and group members by event and group, with no filter on the enrolment', async () => {
  const { AGENDA_FIELDS: { events, groups } } = await import('../../src/pages/api/projects/fetchProjectAgenda.js');
  // req.db filters a link that is asked for, so none is: only numbers
  for (const [name, list, numbers] of [['event attendees', events.select.event_attendees, ['id', 'enrolleeId', 'attendance_status']], ['group members', groups.select.participants, ['id', 'participantId']]]) {
    assert.deepEqual(list, { orderBy: { id: 'asc' }, select: Object.fromEntries(numbers.map((field) => [field, true])) }, `${name}: no where, a fixed order, and only numbers`);
  }
  assert.deepEqual(events.select.event_groups, { select: { groupId: true } });
});

test('people and groups of another project, by an older link: shown where the project is the organization\'s own, left out where not', async () => {
  store = createSchemaDb(made());
  const t = store.tables;
  const foreign = { enrolment: t.project_participants.find((row) => row.projectId === 1301 + SHIFT).id, group: t.groups.find((row) => row.projectId === 1301 + SHIFT).id };
  t.project_participants.push({ id: 1492, projectId: 1302, participantId: 'own-person-2', status: 'active' });
  t.groups.push({ id: 1992, groupName: 'Of the second project', projectId: 1302, chipColor: '#222222' });
  t.event_attendees.push(...[foreign.enrolment, 1492].map((enrolleeId, index) => ({ id: 1994 + index, eventsId: 1951, enrolleeId, attendance_status: 'scheduled' })));
  t.group_participants.push(...[foreign.enrolment, 1492].map((participantId, index) => ({ id: 1994 + index, groupId: 1901, participantId })));
  t.event_groups.push(...[foreign.group, 1992].map((groupId, index) => ({ id: 1994 + index, eventsId: 1951, groupId })));
  const res = await callRoute(agendaRoute, 'POST', { body: { projectId: 1301 }, orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  const event = res.body.data.events.find((row) => row.id === 1951);
  const group = res.body.data.groups.find((row) => row.id === 1901);
  assert.deepEqual(event.event_attendees.map(({ enrolleeId, enrollee }) => [enrolleeId, enrollee.id, enrollee.participant.id]), [[1401, 1401, 'own-person'], [1492, 1492, 'own-person-2']]);
  assert.deepEqual(group.participants.map(({ participant }) => [participant.id, participant.participant.id]), [[1401, 'own-person'], [1492, 'own-person-2']]);
  assert.deepEqual(event.event_groups.map(({ groupId, groups }) => [groupId, groups.id, groups.groupName]), [[1901, 1901, 'Own group 1901'], [1992, 1992, 'Of the second project']]);
  // And the lists of the project itself hold neither
  assert.deepEqual([res.body.data.participants.map(({ id }) => id), res.body.data.groups.map(({ id }) => id)], [[1401, 1402], [1901, 1902]]);
});

test('a person taken out of the project is in no event and no group; one inactive stays', async () => {
  store = createSchemaDb(made());
  const t = store.tables;
  // A second person in the group and at the event, then taken out of the project; a third only inactive
  t.participants.push({ ...t.participants[0], id: 'own-person-removed', lastName: 'removed' }, { ...t.participants[0], id: 'own-person-inactive', lastName: 'inactive' });
  t.project_participants.push({ id: 1490, projectId: 1301, participantId: 'own-person-removed', status: 'removed' }, { id: 1491, projectId: 1301, participantId: 'own-person-inactive', status: 'inactive' });
  t.group_participants.push({ id: 1990, groupId: 1901, participantId: 1490 }, { id: 1991, groupId: 1901, participantId: 1491 });
  t.event_attendees.push({ id: 1992, eventsId: 1951, enrolleeId: 1490, attendance_status: 'scheduled' }, { id: 1993, eventsId: 1951, enrolleeId: 1491, attendance_status: 'scheduled' });
  const res = await callRoute(agendaRoute, 'POST', { body: { projectId: 1301 }, orgContext: structuredClone(OWN_CONTEXT) });
  const event = res.body.data.events.find((row) => row.id === 1951);
  const group = res.body.data.groups.find((row) => row.id === 1901);
  assert.deepEqual(event.event_attendees.map((row) => row.enrolleeId), [1401, 1491], 'the removed one is left out, in id order');
  assert.deepEqual(group.participants.map((row) => row.participant.id), [1401, 1491]);
  assert.ok(!JSON.stringify(res.body.data.events).includes('"status"') && !JSON.stringify(res.body.data.groups).includes('"status"'), 'the enrolment status stays on the server');
});
