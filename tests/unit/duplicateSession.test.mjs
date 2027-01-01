// Run with: node --test tests/unit/duplicateSession.test.mjs
// "Duplicate" in a session's menu: what the copy carries, what it leaves behind, and that the original
// stays as it is. The real route, on a database of two organizations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // loading the plan check starts the payment client
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

const at = (hour) => new Date(Date.UTC(2027, 0, 5, hour));
const TIMES = { start: at(10).toISOString(), end: at(12).toISOString() };
const CONTEXT = { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1], permissions: [] };

let store;
function reset(change = () => {}) {
  const tables = {
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In' }],
    projects: [{ id: 10, title: 'Project A', sub_organizationId: 1 }, { id: 11, title: 'Other project A', sub_organizationId: 1 }, { id: 90, title: 'Project B', sub_organizationId: 9 }],
    courses: [{ id: 5, title: 'Course A', sub_organizationId: 1 }, { id: 95, title: 'Course B', sub_organizationId: 9 }],
    course_versions: [{ id: 51, courseId: 5 }],
    training_recipients: [{ id: 1, sub_organizationId: 1 }, { id: 9, sub_organizationId: 9 }],
    rooms: [{ id: 6, trainingRecipientId: 1 }, { id: 96, trainingRecipientId: 9 }],
    instructors: [{ id: 7, sub_organizationId: 1 }, { id: 8, sub_organizationId: 1 }, { id: 97, sub_organizationId: 9 }, { id: 98, sub_organizationId: 1, deletedAt: at(1) }],
    groups: [{ id: 20, projectId: 10 }, { id: 21, projectId: 11 }],
    participants: [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, firstName: `P${n}`, lastName: 'X', sub_organization: 1, deletedAt: n === 5 ? at(1) : null })),
    project_participants: [
      { id: 31, projectId: 10, participantId: 'p1', status: 'active' },
      { id: 32, projectId: 10, participantId: 'p2', status: 'active' },
      { id: 33, projectId: 10, participantId: 'p3', status: 'removed' },
      { id: 34, projectId: 11, participantId: 'p4', status: 'active' },
      { id: 35, projectId: 10, participantId: 'p5', status: 'active' }
    ],
    group_participants: [{ id: 1, groupId: 20, participantId: 31 }],
    events: [{
      id: 101, projectId: 10, title: 'Session', description: 'About it', eventType: 'course', courseId: 5, courseVersionId: 51, roomId: 6,
      start: at(9), end: at(11), allDay: false, color: '#111', textColor: '#222', backgroundColor: '#333', borderColor: '#444', eventStatus: 'Active',
      timezone: 'America/Toronto', deliveryMode: 'hybrid', meetingLink: 'https://example.test/meet', extendedProps: { location: 'Second floor', notes: 'Went well', audit: [1] }
    }, { id: 901, projectId: 90, title: 'Session B', start: at(9), end: at(11), allDay: false }],
    event_instructors: [{ id: 1, eventId: 101, instructorId: 7, role: 'main' }, { id: 2, eventId: 101, instructorId: 8, role: 'assistant' }],
    event_groups: [{ id: 1, eventsId: 101, groupId: 20 }],
    event_attendees: [
      { id: 1, eventsId: 101, enrolleeId: 31, attendance_status: 'present', attendanceType: 'group' },
      { id: 2, eventsId: 101, enrolleeId: 32, attendance_status: 'absent', attendanceType: 'individual' }
    ],
    event_module_progress: [{ id: 1, eventId: 101, moduleId: 1, completed: true }]
  };
  change(tables);
  store = createSchemaDb(tables);
}
reset();
useAsSharedClient(() => store);
const route = (await import('../../src/pages/api/events/duplicate.js')).default;
const duplicate = (body, orgContext = CONTEXT) => callRoute(route, 'POST', { body: { eventId: 101, ...TIMES, ...body }, orgContext });
const linked = (table, key, id, ...fields) => store.tables[table].filter((row) => row[key] === id).map((row) => fields.map((field) => row[field]));

test('the copy is the same session at the new time, and nobody has been there yet', async () => {
  reset();
  const before = structuredClone(store.tables);
  const { statusCode, body } = await duplicate();
  assert.deepEqual([statusCode, body.success], [200, true]);

  const { id, start, end, extendedProps, ...copy } = store.tables.events.find((row) => row.id === body.eventId);
  assert.deepEqual([start, end], [at(10), at(12)]);
  const { id: _, start: __, end: ___, extendedProps: ____, ...original } = before.events[0];
  for (const [field, value] of Object.entries(original)) assert.deepEqual(copy[field], value, field);
  assert.deepEqual(extendedProps, { location: 'Second floor' }, 'the place, not the notes');

  assert.deepEqual(linked('event_instructors', 'eventId', id, 'instructorId', 'role'), [[7, 'main'], [8, 'assistant']]);
  assert.deepEqual(linked('event_groups', 'eventsId', id, 'groupId'), [[20]]);
  assert.deepEqual(linked('event_attendees', 'eventsId', id, 'enrolleeId', 'attendance_status', 'attendanceType'), [[31, 'scheduled', 'group'], [32, 'scheduled', 'individual']]);
  assert.deepEqual(linked('event_module_progress', 'eventId', id, 'id'), []);

  // The original, with everything on it, is as it was
  for (const [table, rows] of Object.entries(before)) assert.deepEqual(store.tables[table].slice(0, rows.length), rows, table);
});

test('what is not of this project or organization, removed or deleted stays behind', async () => {
  reset((tables) => {
    Object.assign(tables.events[0], { courseId: 95, roomId: 96 });
    tables.event_instructors.push({ id: 3, eventId: 101, instructorId: 97, role: 'main' }, { id: 4, eventId: 101, instructorId: 98, role: 'main' });
    tables.event_groups.push({ id: 2, eventsId: 101, groupId: 21 });
    tables.event_attendees.push({ id: 3, eventsId: 101, enrolleeId: 33 }, { id: 4, eventsId: 101, enrolleeId: 34 }, { id: 5, eventsId: 101, enrolleeId: 35 });
  });
  const { body: { eventId: id } } = await duplicate();
  const copy = store.tables.events.find((row) => row.id === id);
  assert.deepEqual([copy.courseId ?? null, copy.courseVersionId ?? null, copy.roomId ?? null], [null, null, null], 'a course and a room of another organization');
  assert.deepEqual(linked('event_instructors', 'eventId', id, 'instructorId'), [[7], [8]], 'an instructor of another organization, and a deleted one');
  assert.deepEqual(linked('event_groups', 'eventsId', id, 'groupId'), [[20]], 'a group of another project');
  assert.deepEqual(linked('event_attendees', 'eventsId', id, 'enrolleeId'), [[31], [32]], 'a person who was removed, one of another project, and a deleted one');
});

test('a session that is not there, or a time that is none, makes no copy', async () => {
  const refused = async (status, body, context) => {
    const count = store.tables.events.length;
    const res = await duplicate(body, context);
    assert.deepEqual([res.statusCode, store.tables.events.length], [status, count], JSON.stringify(body));
  };
  reset();
  for (const eventId of [901, 999]) await refused(404, { eventId });
  await refused(404, {}, { ...CONTEXT, subOrganizationIds: [9] });
  await refused(404, {}, { ...CONTEXT, subOrganizationIds: [] });
  for (const body of [{ eventId: undefined }, { eventId: 'abc' }, { eventId: { id: 101 } }, { start: undefined }, { end: 'tomorrow' }, { start: null }, { end: { gt: 1 } }]) await refused(400, body);
});

test('the whole copy, or nothing', async () => {
  for (const table of ['event_instructors', 'event_groups', 'event_attendees']) {
    reset();
    const before = structuredClone(store.tables);
    store.db[table].createMany = async () => { throw new Error('the database stopped'); };
    await assert.rejects(duplicate(), /the database stopped/);
    for (const name of ['events', 'event_instructors', 'event_groups', 'event_attendees']) assert.deepEqual(store.tables[name], before[name], `${table} fails: ${name}`);
  }
});

test('the plan rule of a new session: where that is refused, a copy is too', async () => {
  const bothFor = async (organizationId, customFeatures) => {
    reset((tables) => {
      tables.organizations = [{ id: organizationId, title: 'A' }];
      tables.subscription_plans = [{ id: 1, planId: 'professional', name: 'Professional' }];
      tables.subscriptions = [{ id: 1, organizationId, planId: 'professional', status: 'active', currentPeriodEnd: at(23), customFeatures }];
    });
    const orgContext = { ...CONTEXT, organizationId };
    const create = (await import('../../src/pages/api/calendar/db-create-event.js')).default;
    const made = await callRoute(create, 'POST', { body: { projectId: 10, newEvent: { title: 'New', allDay: false, ...TIMES } }, orgContext });
    return [made.statusCode, (await duplicate({}, orgContext)).statusCode, store.tables.events.length];
  };
  assert.deepEqual(await bothFor('org-with', null), [200, 200, 4]);
  assert.deepEqual(await bothFor('org-without', ['!event_management']), [403, 403, 2]);
});
