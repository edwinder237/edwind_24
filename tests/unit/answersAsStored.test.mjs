// Run with: node --test tests/unit/answersAsStored.test.mjs
// The answers say what the database has: a length only where there is one, somebody's own role, and days on the
// calendar of the project or of the person who asks. Each day is asked for east and west of UTC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute, makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

let store;
useAsSharedClient(() => store);
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true };
const ask = (route, method, sent) => callRoute(route, method, { orgContext, ...sent });
const date = (text) => new Date(text);
const ZONES = ['UTC', 'America/Toronto', 'Pacific/Auckland'];

const person = (id, more) => ({ id, firstName: id, lastName: 'One', email: `${id}@example.test`, sub_organization: 1, profilePrefs: {}, credentials: {}, ...more });
const project = (id, more) => ({ id, title: `P${id}`, sub_organizationId: 1, projectStatus: 'ongoing', ...more });
const course = (id) => ({ id, title: `C${id}`, sub_organizationId: 1, createdBy: 'user_b' });
const modules = (courseId, ...lengths) => lengths.map((_, i) => ({ id: courseId * 10 + i, title: 'M', courseId, moduleOrder: i, published: true, customDuration: 500, duration: 500 }));
const activities = (courseId, ...lengths) => lengths.flatMap((durations, i) => durations.map((duration, j) => (
  { id: courseId * 100 + i * 10 + j, title: 'A', moduleId: courseId * 10 + i, duration, ActivityOrder: j, published: true, activityType: 'x' }
)));

test('a course on somebody\'s page has the length of its activities, or none', async () => {
  const route = await load('participants/learning-activities');
  const LENGTHS = { 1: [[20, 25], [60]], 2: [[40]], 3: [[null]], 4: [], 5: [[60, 60]], 6: [[]] };
  const ids = Object.keys(LENGTHS).map(Number);
  const person1 = { eventsId: 1, enrolleeId: 501, attendance_status: 'present' };
  store = createSchemaDb({
    projects: [project(10)],
    participants: [person('ann')],
    project_participants: [{ id: 501, projectId: 10, participantId: 'ann', status: 'active' }],
    courses: ids.map(course),
    modules: ids.flatMap((id) => modules(id, ...LENGTHS[id])),
    activities: ids.flatMap((id) => activities(id, ...LENGTHS[id])),
    // Two courses by their progress, the others by a session
    courses_enrollee_progress: [{ id: 1, courseId: 1, enrolleeId: 501, completed: false }, { id: 2, courseId: 3, enrolleeId: 501, completed: true }],
    events: [2, 4, 5, 6].map((courseId) => ({ id: courseId, title: 'E', projectId: 10, courseId, start: date('2027-01-04T14:00Z'), end: date('2027-01-04T15:00Z') })),
    event_attendees: [2, 4, 5, 6].map((eventsId) => ({ ...person1, id: eventsId, eventsId }))
  });
  const res = await ask(route, 'GET', { query: { participantId: 'ann', projectId: '10' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const answer = Object.fromEntries(res.body.activities.map((one) => [one.id, [one.duration, one.totalModules, one.completed]]));
  assert.deepEqual(answer, {
    1: ['1h 45m', undefined, false], 3: [null, undefined, true], // by their progress
    2: ['40 min', 1, false], 4: [null, 0, true], 5: ['2h', 1, false], 6: [null, 0, true] // a module without activities doesn't count
  });
});

test('the day of somebody\'s progress is the one in the project', async () => {
  const route = await load('participants/learning-activities');
  const days = [];
  for (const timezone of [...ZONES, null]) {
    store = createSchemaDb({
      projects: [project(10)],
      project_settings: timezone ? [{ id: 1, projectId: 10, timezone }] : [],
      participants: [person('ann')],
      project_participants: [{ id: 501, projectId: 10, participantId: 'ann', status: 'active' }],
      courses: [course(1), course(2)],
      courses_enrollee_progress: [
        { id: 1, courseId: 1, enrolleeId: 501, completed: true, lastUpdated: date('2027-01-05T02:30Z') },
        { id: 2, courseId: 2, enrolleeId: 501, completed: true, lastUpdated: date('2027-01-05T12:30Z') }
      ]
    });
    const res = await ask(route, 'GET', { query: { participantId: 'ann', projectId: '10' } });
    days.push([timezone, ...res.body.activities.map((one) => one.date)]);
  }
  assert.deepEqual(days, [
    ['UTC', '2027-01-05', '2027-01-05'],
    ['America/Toronto', '2027-01-04', '2027-01-05'],
    ['Pacific/Auckland', '2027-01-05', '2027-01-06'],
    [null, '2027-01-05', '2027-01-05']
  ]);
});

test('a recipient\'s page has the role of each person, and only the numbers of each project', async () => {
  const [single, activity] = [await load('training-recipients/fetchSingle'), await load('training-recipients/fetchActivity')];
  store = createSchemaDb({
    training_recipients: [{ id: 5, name: 'R', sub_organizationId: 1 }],
    projects: [project(10, { trainingRecipientId: 5, summary: 'About' }), project(11, { trainingRecipientId: 5 })],
    groups: [{ id: 1, groupName: 'G', projectId: 10 }],
    events: [1, 2, 3].map((id) => ({ id, title: `E${id}`, projectId: id === 3 ? 11 : 10, start: date('2026-01-04T14:00Z'), end: date('2026-01-04T15:00Z') })),
    sub_organization_participant_role: [{ id: 7, title: 'Welder', sub_organizationId: 1 }],
    participants: [person('ann', { roleId: 7, trainingRecipientId: 5 }), person('ben', { trainingRecipientId: 5 })],
    project_participants: ['ann', 'ben'].map((participantId, i) => ({ id: 501 + i, projectId: 10, participantId, status: 'active', trainingRecipientId: 5 }))
  });
  const { body, statusCode } = await ask(single, 'GET', { query: { id: '5' } });
  assert.equal(statusCode, 200, JSON.stringify(body));
  assert.deepEqual(body.participants.map((one) => [one.firstName, one.projects[0].role]), [['ann', 'Welder'], ['ben', 'Participant']]);
  assert.deepEqual(body.projects.map(({ id, description, participantCount, groupCount, eventCount, participants }) => [id, description ?? null, participantCount, groupCount, eventCount, participants]), [
    [10, 'About', 2, 1, 2, undefined], [11, null, 0, 0, 1, undefined]
  ]);
  assert.equal(body.recipient.stats.totalEvents, 3);

  const { body: { data } } = await ask(activity, 'GET', { query: { id: '5' } });
  assert.deepEqual([Object.keys(data).sort(), data.activities.length], [['activities', 'pagination', 'summary'], 1 + 2 + 2 + 3]);
});

test('a new instructor is answered with the fields that the route names', async () => {
  const route = await load('instructors/createInstructor');
  store = createSchemaDb({ organizations: [{ id: 'org-a', title: 'A' }], sub_organizations: [{ id: 1, title: 'A1', organizationId: 'org-a' }], instructors: [], subscriptions: [] });
  const res = await ask(route, 'POST', { body: { firstName: 'Ida', lastName: 'One', email: 'ida@example.test' } });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual([res.body.instructor.firstName, res.body.data.email, res.body.instructor.sub_organizationId], ['Ida', 'ida@example.test', 1]);
  assert.deepEqual(Object.keys(res.body.instructor).filter((name) => ['createdBy', 'updatedBy'].includes(name)), []);
  assert.equal(store.tables.instructors[0].createdBy, 'user_a', 'it is saved all the same');
});

test('a project is late from the day after its last one, on its own calendar', async (t) => {
  const route = await load('notifications/sync');
  // Each project ends on Friday January 8: the midnight of that day where it is. In Vancouver it was chosen by somebody in Toronto
  const ENDS = { UTC: '2027-01-08T00:00Z', 'America/Toronto': '2027-01-08T05:00Z', 'Pacific/Auckland': '2027-01-07T11:00Z', 'Asia/Kolkata': '2027-01-07T18:30Z', 'America/Vancouver': '2027-01-08T05:00Z' };
  const lateAt = async (now) => {
    t.mock.timers.enable({ apis: ['Date'], now: date(now) });
    const zones = Object.entries(ENDS);
    store = createSchemaDb({
      projects: [
        ...zones.map(([timezone], i) => project(i + 1, { title: timezone })),
        project(8, { title: 'no end' }), project(9, { title: 'without settings', endDate: date('2027-01-08T16:23:45Z') }),
        project(7, { title: 'done', projectStatus: 'completed', endDate: date('2026-01-08T12:00Z') })
      ],
      project_settings: zones.map(([timezone, end], i) => ({ id: i + 1, projectId: i + 1, timezone, endDate: date(end) })),
      notifications: []
    });
    const res = makeRes();
    await route.POST({ method: 'POST', body: {}, query: {}, headers: {}, orgContext, db: store.db }, res);
    t.mock.timers.reset();
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.created, store.tables.notifications.length);
    return store.tables.notifications.map((one) => one.message.replace(/ past its end date and not yet completed\./, ''));
  };
  assert.deepEqual(await lateAt('2027-01-08T09:00Z'), [], 'on the last day itself');
  // Saturday 1:00 in Auckland, and still Friday in the others
  assert.deepEqual(await lateAt('2027-01-08T12:00Z'), ['"Pacific/Auckland" is 1 day']);
  // Saturday 3:00 UTC: Friday evening in Toronto
  assert.deepEqual(await lateAt('2027-01-09T03:00Z'), ['"UTC" is 1 day', '"Pacific/Auckland" is 1 day', '"Asia/Kolkata" is 1 day', '"without settings" is 1 day']);
  assert.deepEqual(await lateAt('2027-01-10T20:00Z'), ['"UTC" is 2 days', '"America/Toronto" is 2 days', '"Pacific/Auckland" is 3 days', '"Asia/Kolkata" is 3 days', '"America/Vancouver" is 2 days', '"without settings" is 2 days']);
});

test('the days of a course\'s history are those of who asks', async () => {
  const route = await load('courses/[courseId]/audit-history');
  // Every hour of three days
  const start = Date.parse('2027-01-04T00:00Z');
  store = createSchemaDb({
    courses: [course(1)],
    course_audit_logs: Array.from({ length: 72 }, (_, i) => ({ id: i + 1, courseId: 1, entityType: 'course', actionType: 'update', changedBy: 'user_a', changedByName: 'A', changedAt: new Date(start + i * 3600000 + 1800000) }))
  });
  const shown = async (query) => {
    const res = await ask(route, 'GET', { query: { courseId: '1', limit: '100', ...query } });
    assert.equal(res.statusCode, 200, `${JSON.stringify(query)} ${JSON.stringify(res.body)}`);
    const times = res.body.history.map((one) => new Date(one.changedAt).toISOString().slice(5, 16));
    return [times.length, times.at(-1), times[0]];
  };
  const one = { startDate: '2027-01-05', endDate: '2027-01-05' };
  assert.deepEqual(await shown(one), [24, '01-05T00:30', '01-05T23:30'], 'without a zone, those of UTC');
  assert.deepEqual(await shown({ ...one, timezone: 'UTC' }), [24, '01-05T00:30', '01-05T23:30']);
  assert.deepEqual(await shown({ ...one, timezone: 'America/Toronto' }), [24, '01-05T05:30', '01-06T04:30']);
  assert.deepEqual(await shown({ ...one, timezone: 'Pacific/Auckland' }), [24, '01-04T11:30', '01-05T10:30']);
  assert.deepEqual(await shown({ ...one, timezone: 'Mars/Base' }), [24, '01-05T00:30', '01-05T23:30'], 'one that can\'t be read is as none');
  assert.deepEqual(await shown({ startDate: '2027-01-06', timezone: 'America/Toronto' }), [19, '01-06T05:30', '01-06T23:30']);
  assert.deepEqual(await shown({ endDate: '2027-01-04', timezone: 'America/Toronto' }), [29, '01-04T00:30', '01-05T04:30']);
  // What is asked while a year is typed, and the farthest day there is. The database knows the years 1 to 9999
  const { count } = store.db.course_audit_logs;
  store.db.course_audit_logs.count = (args) => {
    for (const moment of Object.values(args.where.changedAt)) assert.match(moment.toISOString(), /^\d{4}-/);
    return count(args);
  };
  for (const timezone of ZONES) {
    for (const startDate of ['0001-01-01', '0002-01-04', '0202-01-04']) assert.deepEqual(await shown({ startDate, timezone }), [72, '01-04T00:30', '01-06T23:30']);
    assert.deepEqual(await shown({ endDate: '9999-12-31', timezone }), [72, '01-04T00:30', '01-06T23:30']);
    assert.deepEqual(await shown({ endDate: '0002-01-04', timezone }), [0, undefined, undefined]);
  }
  for (const query of store.writes) assert.fail(JSON.stringify(query));
});
