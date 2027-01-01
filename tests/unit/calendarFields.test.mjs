// Run with: node --test tests/unit/calendarFields.test.mjs
// The sessions of a project say what they accept when they are made, changed and deleted. Here: what each screen
// really sends is saved, what it doesn't send stays, and a refusal says what is wrong and changes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // loading the plan check starts the payment client
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

const at = (time) => `2027-01-05T${time}:00.000Z`;
let store;
useAsSharedClient(() => store);
const session = (id, more = {}) => ({
  id, projectId: 10, title: `Session ${id}`, description: 'In words', eventType: 'course', courseId: 5, supportActivityId: null, roomId: 6, start: new Date(at('10:00')), end: new Date(at('11:00')), allDay: false,
  color: '#111111', textColor: '#ffffff', backgroundColor: '#111111', borderColor: '#111111', editable: true, eventStatus: 'Active', timezone: 'America/Toronto', deliveryMode: 'in_person', meetingLink: null, extendedProps: { notes: 'Typed' }, ...more,
});
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // what isn't in the list of a route
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In', email: 'a@example.test' }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 90, title: 'Foreign', sub_organizationId: 9 }],
    courses: [{ id: 5, title: 'Course', cuid: 'c5', sub_organizationId: 1 }, { id: 95, title: 'Foreign', cuid: 'c95', sub_organizationId: 9 }],
    training_recipients: [{ id: 18, name: 'Client', sub_organizationId: 1 }],
    rooms: [{ id: 6, name: 'Room', trainingRecipientId: 18 }],
    instructors: [{ id: 51, firstName: 'Own', lastName: 'Instructor', sub_organizationId: 1 }, { id: 59, firstName: 'Foreign', lastName: 'Instructor', sub_organizationId: 9 }],
    groups: [{ id: 20, projectId: 10, groupName: 'Red' }, { id: 21, projectId: 10, groupName: 'Blue' }],
    events: [session(101), session(102, { start: new Date('1999-05-05T10:00:00Z'), end: new Date('1999-05-05T11:00:00Z'), eventType: 'kickoff', deliveryMode: 'hybrid', timezone: 'Somewhere' }), session(190, { projectId: 90 })],
    event_groups: [{ id: 1, eventsId: 101, groupId: 20 }],
    event_instructors: [{ id: 1, eventId: 101, instructorId: 51 }],
    calendar_event_mappings: [],
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const [create, update, remove] = await Promise.all(['db-create-event', 'db-update-event', 'db-delete-event'].map((name) => load(`calendar/${name}`)));
/** As a browser sends it: what is undefined isn't there */
const send = async (route, body) => { const { statusCode: status, body: answer } = await callRoute(route, 'POST', { orgContext, body: JSON.parse(JSON.stringify(body)) }); return { status, answer, says: answer?.error }; };
const refused = async (route, body, status, says) => {
  const before = structuredClone(store.tables);
  const got = await send(route, body);
  assert.deepEqual([got.status, got.says], [status, says], JSON.stringify(body));
  for (const [table, rows] of Object.entries(before)) assert.deepEqual(store.tables[table], rows, table);
};
const stored = (id) => { const row = store.tables.events.find((one) => one.id === id); return row && Object.fromEntries(Object.keys(session(0)).map((name) => [name, row[name] ?? null])); };

// ---------- a new session ----------

const ADDED = { title: 'Course', start: at('14:00'), end: at('16:00'), eventType: 'course', courseId: 5, projectId: 10, description: '', color: '#1976d2', textColor: '#fff', allDay: false, location: '', instructor: { id: 51, firstName: 'Own' }, timezone: null, extendedProps: { curriculumId: 4 } };

test('a session added in the window, from a course or typed', async () => {
  assert.equal((await send(create, { projectId: 10, events: [], newEvent: ADDED })).status, 200);
  const made = stored(store.tables.events.at(-1).id);
  assert.deepEqual(made, { ...session(made.id), title: 'Course', description: null, roomId: null, start: new Date(at('14:00')), end: new Date(at('16:00')), color: '#1976d2', textColor: '#fff', backgroundColor: '#4285F4', borderColor: '#000000', timezone: null, extendedProps: {} });
  assert.deepEqual([store.tables.event_instructors.length, store.tables.event_groups.length], [1, 1], 'nobody is put on it');
  const [{ metadata }] = store.tables.course_audit_logs;
  assert.deepEqual([metadata.title, metadata.start, metadata.end], ['Course', at('14:00'), at('16:00')]);

  assert.equal((await send(create, { projectId: '10', newEvent: { title: 'Break', eventType: 'other', start: at('12:00'), end: at('13:00'), allDay: null, roomId: '6', deliveryMode: 'remote', meetingLink: 'https://meet.example.test/1', timezone: 'UTC' } })).status, 200);
  const typed = stored(store.tables.events.at(-1).id);
  const long = 'In many words. '.repeat(2000);
  assert.equal((await send(create, { projectId: 10, newEvent: { ...ADDED, description: long } })).status, 200);
  assert.equal(stored(store.tables.events.at(-1).id).description, long);
  assert.deepEqual([typed.title, typed.eventType, typed.allDay, typed.roomId, typed.deliveryMode, typed.meetingLink, typed.timezone, typed.courseId], ['Break', 'other', false, 6, 'remote', 'https://meet.example.test/1', 'UTC', null]);
});

test('a new session without what it needs', async () => {
  const cases = [[{ title: undefined }, 'The title is missing'], [{ title: 5 }, "The event can't be read: The title can't be read"], [{ start: undefined }, "The event can't be read: The start is missing"], [{ end: 'soon' }, "The event can't be read: The end can't be read"], [{ end: at('13:59') }, "A session can't end before it starts"], [{ allDay: 'perhaps' }, 'The event can\'t be read: "All day" isn\'t a yes or a no'], [{ courseId: 'x' }, "The event can't be read: The course's number isn't a number"], [{ title: 'x'.repeat(10_001) }, "The event can't be read: The title is longer than 10000 characters"]];
  for (const [more, says] of cases) await refused(create, { projectId: 10, newEvent: { ...ADDED, ...more } }, 400, says);
  await refused(create, { projectId: 10 }, 400, 'The event is missing');
  await refused(create, { newEvent: ADDED }, 400, "The project's number is missing");
  await refused(create, { projectId: 90, newEvent: ADDED }, 404, 'Project not found');
  await refused(create, { projectId: 10, newEvent: { ...ADDED, courseId: 95 } }, 404, 'Course not found');
});

// ---------- a change of a session ----------

// As the window "Edit Event" sends it: its form, without the groups when they are the same
const FORM = { title: 'Renamed', description: '', eventType: 'course', allDay: false, location: '', instructor: { id: 51, firstName: 'Own', lastName: 'Instructor', email: 'i@example.test' }, color: '#222222', backgroundColor: '#222222', courseId: 5, supportActivityId: null, timezone: 'America/Toronto', roomId: 6, deliveryMode: 'in_person', meetingLink: '', start: at('10:00'), end: at('12:00'), textColor: '#fff', projectId: 10 };
const change = (id, event) => send(update, { eventId: id, event: { id, ...event, projectId: 10 } });

test('the window of a session saves its form', async () => {
  const before = stored(101);
  assert.equal((await change(101, FORM)).status, 200);
  assert.deepEqual(stored(101), { ...before, title: 'Renamed', description: null, end: new Date(at('12:00')), color: '#222222', backgroundColor: '#222222', textColor: '#fff', extendedProps: { notes: 'Typed', location: '' } });
  assert.deepEqual([store.tables.event_instructors.map((row) => row.instructorId), store.tables.event_groups.map((row) => row.groupId)], [[51], [20]]);
  // Remote, by a link
  assert.equal((await change(101, { ...FORM, deliveryMode: 'remote', meetingLink: 'https://meet.example.test/2', roomId: null, description: 'In words. '.repeat(2000) })).status, 200);
  const remote = stored(101);
  assert.deepEqual([remote.deliveryMode, remote.meetingLink, remote.roomId, remote.description.length, remote.extendedProps], ['remote', 'https://meet.example.test/2', null, 20_000, { notes: 'Typed' }]);
  // Nobody teaches it, and another group
  assert.equal((await change(101, { ...FORM, instructor: null, selectedGroups: [21, '21'] })).status, 200);
  assert.deepEqual([store.tables.event_instructors.length, store.tables.event_groups.map((row) => row.groupId)], [0, [21]]);
});

test('a card sends its new times, its colour or a group: the rest stays', async () => {
  const before = stored(101);
  const kept = async (event, now) => { assert.equal((await change(101, event)).status, 200, JSON.stringify(event)); assert.deepEqual(stored(101), { ...before, ...now }); };
  await kept({ start: at('14:00'), end: at('15:00'), title: 'Session 101' }, { start: new Date(at('14:00')), end: new Date(at('15:00')) });
  const as = { title: 'Session 101', start: at('10:00'), end: at('11:00'), allDay: false, description: 'In words', eventType: 'course', courseId: 5, course: { id: 5, title: 'Course' } };
  await kept({ ...as, color: '#333333', backgroundColor: '#333333' }, { color: '#333333', backgroundColor: '#333333' });
  await kept({ ...as, color: '#111111', backgroundColor: '#111111', selectedGroups: [] }, {});
  assert.deepEqual([store.tables.event_groups.length, store.tables.event_instructors.length], [0, 1]);
});

test('a session of long ago is dragged as it is stored, with everything a calendar has of it', async () => {
  const before = stored(102);
  const whole = { ...JSON.parse(JSON.stringify(store.tables.events.find((row) => row.id === 102))), course: { id: 5, modules: [] }, event_groups: [], event_attendees: [{ id: 1 }], event_instructors: [], room: { name: 'Room' }, isConflicting: false };
  assert.equal((await change(102, whole)).status, 200);
  assert.deepEqual(stored(102), before);
  assert.equal((await change(102, { ...whole, start: at('10:00'), end: at('11:00') })).status, 200);
  assert.deepEqual(stored(102), { ...before, start: new Date(at('10:00')), end: new Date(at('11:00')) });
});

test('what a session can\'t be without stays when it is sent empty, the others are emptied', async () => {
  const before = stored(101);
  for (const empty of ['', null]) {
    assert.equal((await change(101, { title: empty, start: empty, end: empty, allDay: empty, extendedProps: empty, selectedGroups: empty })).status, 200);
    assert.deepEqual(stored(101), before);
  }
  assert.deepEqual([store.tables.event_groups.length, store.tables.event_instructors.length], [1, 1]);
  const CAN_BE_EMPTY = ['description', 'color', 'textColor', 'backgroundColor', 'borderColor', 'editable', 'eventStatus', 'timezone', 'meetingLink', 'courseId', 'roomId'];
  assert.equal((await change(101, Object.fromEntries(CAN_BE_EMPTY.map((name) => [name, null])))).status, 200);
  assert.deepEqual(stored(101), { ...before, ...Object.fromEntries(CAN_BE_EMPTY.map((name) => [name, null])) });
});

test('a change that can\'t be read', async () => {
  const cases = [[{ start: 'tomorrow' }, "The event can't be read: The start can't be read"], [{ end: '2027-02-30' }, "The event can't be read: The end can't be read"], [{ selectedGroups: 'x' }, "The event can't be read: The list of groups can't be read"], [{ selectedGroups: ['x'] }, "The event can't be read: The list of groups can't be read: a group's number isn't a number"], [{ instructor: 51 }, "The event can't be read: The instructor can't be read"], [{ instructor: { id: 'x' } }, "The event can't be read: The instructor can't be read: The instructor's number isn't a number"], [{ extendedProps: 'x' }, "The event can't be read: What is kept with the event can't be read"], [{ meetingLink: 'x'.repeat(10_001) }, "The event can't be read: The link to the meeting is longer than 10000 characters"], [{ title: 5 }, "The event can't be read: The title can't be read"]];
  for (const [event, says] of cases) await refused(update, { eventId: 101, event }, 400, says);
  await refused(update, { event: { title: 'X' } }, 400, "The event's number is missing");
  await refused(update, { eventId: 101 }, 400, 'The event is missing');
  await refused(update, { eventId: 190, event: { title: 'X' } }, 404, 'Event not found');
  await refused(update, { eventId: 101, event: { instructor: { id: 59 } } }, 404, 'Instructor not found');
});

test('a session is deleted by its number', async () => {
  await refused(remove, {}, 400, "The event's number is missing");
  await refused(remove, { eventId: '101 or more' }, 400, "The event's number isn't a number");
  await refused(remove, { eventId: 190 }, 404, 'Event not found');
  assert.equal((await send(remove, { eventId: '101', projectId: 10 })).status, 200);
  assert.deepEqual(store.tables.events.map((row) => row.id), [102, 190]);
});
