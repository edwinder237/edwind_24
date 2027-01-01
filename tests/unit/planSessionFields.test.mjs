// Run with: node --test tests/unit/planSessionFields.test.mjs
// The training plans, a course's details and modules, and the copy and the progress of a session say what they accept.
// Here: what their screens really send is saved, what isn't sent stays, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Not real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const at = (hour) => new Date(Date.UTC(2027, 0, 5, hour));
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // what isn't in the list of a route
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own', status: 'active' }, { id: 'org-b', title: 'Other', status: 'active' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }, { id: 9, title: 'Foreign', organizationId: 'org-b' }],
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In' }],
    projects: [{ id: 10, title: 'Own project', sub_organizationId: 1 }, { id: 90, title: 'Foreign project', sub_organizationId: 9 }],
    courses: [{ id: 5, title: 'Own course', sub_organizationId: 1 }, { id: 95, title: 'Foreign course', sub_organizationId: 9 }],
    modules: [{ id: 51, title: 'Second', courseId: 5, moduleOrder: 2 }, { id: 52, title: 'First', courseId: 5, moduleOrder: 1 }, { id: 951, title: 'Foreign', courseId: 95, moduleOrder: 1 }],
    activities: [{ id: 511, title: 'Talk', moduleId: 51, ActivityOrder: 2 }, { id: 512, title: 'Look', moduleId: 51, ActivityOrder: 1 }, { id: 521, title: 'Read', moduleId: 52, ActivityOrder: 1 }],
    curriculums: [{ id: 40, title: 'Own', sub_organizationId: 1 }, { id: 41, title: 'Without a plan', sub_organizationId: 1 }, { id: 49, title: 'Foreign', sub_organizationId: 9 }],
    curriculum_courses: [{ id: 1, curriculumId: 40, courseId: 5 }],
    supportActivities: [{ id: 60, title: 'Lunch', curriculumId: 40 }, { id: 69, title: 'Foreign', curriculumId: 49 }],
    training_plans: [
      { id: 70, curriculumId: 40, projectId: null, title: 'Plan', description: 'As it was', totalDays: 3, status: 'active', createdBy: 'x', createdAt: at(1) },
      { id: 71, curriculumId: 40, projectId: 10, title: 'For a project', totalDays: 1, status: 'draft', createdBy: 'x', createdAt: at(2) },
      { id: 79, curriculumId: 49, projectId: null, title: 'Foreign', totalDays: 1, status: 'draft', createdBy: 'x', createdAt: at(3) },
    ],
    training_plan_days: [{ id: 701, trainingPlanId: 70, dayNumber: 1, dayTitle: 'Day 1' }],
    training_plan_modules: [{ id: 702, trainingPlanDayId: 701, moduleId: 51, courseId: 5, moduleOrder: 1 }],
    events: [{ id: 101, projectId: 10, title: 'Session', courseId: 5, start: at(9), end: at(11), allDay: false }, { id: 901, projectId: 90, title: 'Foreign', courseId: 95, start: at(9), end: at(11), allDay: false }],
    event_module_progress: [{ id: 1, eventId: 101, moduleId: 51, completed: true }, { id: 2, eventId: 101, moduleId: 52, completed: true }],
    event_activity_progress: [{ id: 1, eventId: 101, activityId: 511, completed: true }, { id: 2, eventId: 101, activityId: 521, completed: false }],
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const names = ['training-plans/create', 'training-plans/update', 'training-plans/fetch', 'courses/getCourseDetails', 'courses/getModulesWithActivities', 'events/duplicate', 'events/get-progress', 'events/reset-module-progress'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it. A question has its fields in the address */
const send = async (name, method, sent = {}) => {
  const { statusCode: status, body: answer } = await callRoute(routes[name], method, { orgContext, query: method === 'GET' ? sent : {}, body: method === 'GET' ? {} : JSON.parse(JSON.stringify(sent)) });
  return { status, body: answer };
};
/** What is wrong with it: the sentence of each field, or the one sentence */
const wrong = async (...asked) => { const { status, body } = await send(...asked); return [status, body.details?.fields ?? body.error ?? body.message]; };
/** Refused, and every table as it was */
const refused = async (asked, status, says) => {
  const before = structuredClone(store.tables);
  assert.deepEqual(await wrong(...asked), [status, says]);
  for (const [table, rows] of Object.entries(before)) assert.deepEqual(store.tables[table], rows, table);
};

// ---------- training plans ----------

// As the page of a curriculum sends them: a module, a support activity, and a row in which nothing is chosen yet
const PARTS = [
  { moduleId: 51, courseId: 5, supportActivityId: null, title: 'Second', duration: 45, activities: [{ id: 511, title: 'Talk' }, 'in words'], learningObjectives: [], notes: 'Bring chalk' },
  { supportActivityId: 60, title: 'Lunch', duration: 30 },
  { courseId: '', title: 'New Module' },
];
const DAYS = [{ dayTitle: 'Day 1', dayDescription: null, date: '2027-01-05T00:00:00.000Z', modules: PARTS }, { dayTitle: 'Day 2', modules: [] }];
/** The days of a plan, with what each part is made of */
const daysOf = (planId) => store.tables.training_plan_days.filter((day) => day.trainingPlanId === planId).map((day) => [day.dayNumber, day.dayTitle, day.dayDescription ?? null, day.date ?? null, store.tables.training_plan_modules
  .filter((part) => part.trainingPlanDayId === day.id)
  .map((part) => [part.moduleOrder, ...['moduleId', 'courseId', 'supportActivityId', 'customTitle', 'customDuration', 'activities', 'learningObjectives', 'notes'].map((name) => part[name] ?? null)])]);
const SAVED = [
  [1, 'Day 1', null, new Date('2027-01-05T00:00:00.000Z'), [
    [1, 51, 5, null, 'Second', 45, [{ id: 511, title: 'Talk' }, 'in words'], [], 'Bring chalk'],
    [2, null, null, 60, 'Lunch', 30, null, null, null],
    [3, null, null, null, 'New Module', null, null, null, null],
  ]],
  [2, 'Day 2', null, null, []],
];
const plan = (planId) => ['curriculumId', 'projectId', 'title', 'description', 'totalDays', 'status', 'createdBy'].map((name) => store.tables.training_plans.find(({ id }) => id === planId)[name] ?? null);

test('a new plan: for a project, by title only, and as the page sends it', async () => {
  const short = (await send('training-plans/create', 'POST', { curriculumId: '41', projectId: '10', title: 'Short', totalDays: 0, days: null })).body.data;
  assert.deepEqual([plan(short.id), daysOf(short.id)], [[41, 10, 'Short', null, 5, 'draft', 'user_a'], []]);

  // The curriculum's own plan, next to the one of a project
  const { status, body } = await send('training-plans/create', 'POST', { curriculumId: 41, title: 'Training Plan for Own', description: '2-day training plan', totalDays: 2, days: DAYS, status: 'active', createdBy: 'somebody else' });
  assert.equal(status, 201);
  assert.deepEqual(plan(body.data.id), [41, null, 'Training Plan for Own', '2-day training plan', 2, 'draft', 'user_a']);
  assert.deepEqual(daysOf(body.data.id), SAVED);

  // One for each curriculum and project
  for (const projectId of [undefined, null, '', 10]) await refused(['training-plans/create', 'POST', { curriculumId: 41, projectId, title: 'Again' }], 400, 'A training plan already exists for this curriculum and project combination');
});

test('a plan of many days takes no more questions than one of a few', async () => {
  const questions = async (path, method, days, sent) => {
    const list = Array.from({ length: days }, (_, i) => ({ dayTitle: `Day ${i + 1}`, modules: [{ moduleId: 51 }, { courseId: 5 }, { supportActivityId: 60 }] }));
    Object.assign(store.tables, { training_plan_days: [], training_plan_modules: [] });
    const whole = store;
    const counted = { calls: 0 };
    store = { ...whole, db: failingAt(whole.db, 0, null, counted) };
    const { status, body } = await send(path, method, { ...sent, days: list });
    store = whole;
    assert.ok(status < 300, JSON.stringify(body));
    assert.deepEqual(daysOf(body.data.id).map(([number, , , , parts]) => [number, parts.length]), list.map((_, i) => [i + 1, 3]));
    return counted.calls;
  };
  const few = await questions('training-plans/create', 'POST', 2, { curriculumId: 41, title: 'Short' });
  store.tables.training_plans.pop();
  assert.equal(await questions('training-plans/create', 'POST', 40, { curriculumId: 41, title: 'Long' }), few);
  assert.equal(await questions('training-plans/update', 'PUT', 40, { id: 70 }), await questions('training-plans/update', 'PUT', 2, { id: 70 }));
});

test('a plan that can\'t be saved says why', async () => {
  const create = (sent) => ['training-plans/create', 'POST', { curriculumId: 41, title: 'T', ...sent }];
  await refused(['training-plans/create', 'POST', {}], 400, { curriculumId: 'The curriculum\'s number is missing', title: 'The title is missing' });
  await refused(create({ curriculumId: 'x', projectId: 'y', title: 5, description: [], totalDays: 'two', days: 'x' }), 400, {
    curriculumId: 'The curriculum\'s number isn\'t a number', projectId: 'The project\'s number isn\'t a number', title: 'The title can\'t be read', description: 'The description can\'t be read', totalDays: 'The number of days isn\'t a number', days: 'The list of days can\'t be read',
  });
  const inPart = (says) => ({ days: `The list of days can't be read: a day can't be read: its list of parts can't be read: a part can't be read: ${says}` });
  for (const [part, says] of [
    [{ moduleId: 'x' }, 'its module isn\'t a number'], [{ courseId: '1e2' }, 'its course isn\'t a number'], [{ supportActivityId: {} }, 'its support activity isn\'t a number'],
    [{ title: 5 }, 'its title can\'t be read'], [{ duration: 'long' }, 'its length isn\'t a number'], [{ notes: [] }, 'its notes can\'t be read'],
    [{ activities: ['a\u0000b'] }, 'its activities can\'t be read'], [{ learningObjectives: 'a\u0000b' }, 'its objectives can\'t be read'],
  ]) await refused(create({ days: [{ modules: [part] }] }), 400, inPart(says));
  for (const [day, says] of [[null, 'a day is missing'], [{ dayTitle: 5 }, 'a day can\'t be read: its title can\'t be read'], [{ dayDescription: 5 }, 'a day can\'t be read: its description can\'t be read'], [{ date: 'x' }, 'a day can\'t be read: its date can\'t be read'], [{ modules: 'x' }, 'a day can\'t be read: its list of parts can\'t be read']]) {
    await refused(create({ days: [day] }), 400, { days: `The list of days can't be read: ${says}` });
  }

  for (const [sent, says] of [[{ curriculumId: 49 }, 'Curriculum not found'], [{ projectId: 90 }, 'Project not found'], ...[['moduleId', 951, 'Module'], ['courseId', 95, 'Course'], ['supportActivityId', 69, 'Support activity']].map(([name, number, what]) => [{ days: [{}, { modules: [PARTS[2], { [name]: number }] }] }, `${what} not found`])]) {
    await refused(create(sent), 404, says);
    if (sent.days) await refused(['training-plans/update', 'PUT', { id: 70, ...sent }], 404, says);
  }
});

test('a plan is changed: what isn\'t sent stays, and what it needs can\'t be emptied', async () => {
  const before = [plan(70), daysOf(70)];
  for (const sent of [{}, { title: '', totalDays: null, status: '', days: null }]) assert.equal((await send('training-plans/update', 'PUT', { id: '70', ...sent })).status, 200);
  assert.deepEqual([plan(70), daysOf(70)], before);

  assert.equal((await send('training-plans/update', 'PUT', { id: 70, curriculumId: 41, title: 'Another', description: '', totalDays: 2, status: 'draft', days: DAYS })).status, 200);
  assert.deepEqual([plan(70), daysOf(70)], [[40, null, 'Another', null, 2, 'draft', 'x'], SAVED]);
  assert.equal(store.tables.training_plans[0].updatedBy, 'user_a');
  assert.equal((await send('training-plans/update', 'PUT', { id: 71, days: [{ dayTitle: 'Without parts' }] })).status, 200);
  assert.deepEqual(daysOf(71), [[1, 'Without parts', null, null, []]]);
  assert.equal((await send('training-plans/update', 'PUT', { id: 70, days: [] })).status, 200);
  assert.deepEqual(daysOf(70), []);

  await refused(['training-plans/update', 'PUT', { title: 'T', description: 5, totalDays: [], status: 5, days: {} }], 400, { id: 'The training plan\'s number is missing', description: 'The description can\'t be read', totalDays: 'The number of days isn\'t a number', status: 'The status can\'t be read', days: 'The list of days can\'t be read' });
  await refused(['training-plans/update', 'PUT', { id: 70, title: 5 }], 400, { title: 'The title can\'t be read' });
  await refused(['training-plans/update', 'PUT', { id: 79, title: 'T' }], 404, 'Training plan not found');
});

test('the plans of a curriculum, of a project, and one plan', async () => {
  const found = async (sent) => { const { status, body: { data } } = await send('training-plans/fetch', 'GET', sent); return [status, Array.isArray(data) ? data.map(({ id }) => id).sort() : data.id]; };
  assert.deepEqual(await found({ curriculumId: '40' }), [200, [70, 71]]);
  assert.deepEqual(await found({ curriculumId: '40', projectId: '10', id: '' }), [200, [71]]);
  assert.deepEqual(await found({ curriculumId: '40', projectId: '' }), [200, [70, 71]]);
  assert.deepEqual(await found({ curriculumId: '41' }), [200, []]);
  assert.deepEqual(await found({ curriculumId: '49' }), [200, []]);
  assert.deepEqual(await found({ curriculumId: '' }), [200, [70, 71]]);
  assert.deepEqual(await found({ id: '71' }), [200, 71]);
  assert.deepEqual(await wrong('training-plans/fetch', 'GET', { id: '79' }), [404, 'Training plan not found']);
  assert.deepEqual(await wrong('training-plans/fetch', 'GET', { id: 'x', curriculumId: 'x', projectId: 'x' }), [400, { id: 'The training plan\'s number isn\'t a number', curriculumId: 'The curriculum\'s number isn\'t a number', projectId: 'The project\'s number isn\'t a number' }]);
});

// ---------- a course ----------

test('a course\'s details and its modules, each in its order', async () => {
  const { body: { course } } = await send('courses/getCourseDetails', 'GET', { id: '5' });
  assert.deepEqual([course.title, course.modules.length, course.events.map(({ id }) => id), course.curriculum_courses.map(({ currculum }) => currculum.title)], ['Own course', 2, [101], ['Own']]);
  const { body: { modules } } = await send('courses/getModulesWithActivities', 'GET', { courseId: '5' });
  assert.deepEqual(modules.map(({ id, activities }) => [id, activities.map((activity) => activity.id)]), [[52, [521]], [51, [512, 511]]]);

  for (const [name, field] of [['courses/getCourseDetails', 'id'], ['courses/getModulesWithActivities', 'courseId']]) {
    for (const [sent, says] of [[undefined, 'is missing'], ['', 'is missing'], ['5x', 'isn\'t a number']]) assert.deepEqual(await wrong(name, 'GET', { [field]: sent }), [400, { [field]: `The course's number ${says}` }], name);
    assert.deepEqual(await wrong(name, 'GET', { [field]: '95' }), [404, 'Course not found'], name);
  }
});

// ---------- a session ----------

test('a session is copied to the time that was sent', async () => {
  const copied = async (start, end) => { const { status, body } = await send('events/duplicate', 'POST', { eventId: 101, start, end }); assert.equal(status, 200); return ['start', 'end'].map((name) => store.tables.events.find(({ id }) => id === body.eventId)[name]); };
  // As the menu sends it, and with another time zone
  assert.deepEqual(await copied(at(10).toISOString(), at(12).toISOString()), [at(10), at(12)]);
  assert.deepEqual(await copied('2027-01-05T10:00:00-05:00', '2027-01-05T12:00-05:00'), [at(15), at(17)]);

  const TIMES = { start: at(10).toISOString(), end: at(12).toISOString() };
  await refused(['events/duplicate', 'POST', {}], 400, { eventId: 'The session\'s number is missing', start: 'The start is missing', end: 'The end is missing' });
  // Without a time zone nobody knows which moment it is
  await refused(['events/duplicate', 'POST', { eventId: 'x', start: 'tomorrow', end: '2027-01-05T12:00' }], 400, { eventId: 'The session\'s number isn\'t a number', start: 'The start can\'t be read', end: 'The end can\'t be read' });
  await refused(['events/duplicate', 'POST', { eventId: 101, start: TIMES.end, end: TIMES.start }], 400, 'A session can\'t end before it starts');
  await refused(['events/duplicate', 'POST', { eventId: 901, ...TIMES }], 404, 'Event not found');
});

test('the progress of a session, and of one module taken back', async () => {
  const progress = async () => { const { body: { data } } = await send('events/get-progress', 'GET', { eventId: '101' }); return [data.modules.map(({ moduleId, activities }) => [moduleId, activities.map(({ activityId }) => activityId)]), data.completedModules, data.completedActivities]; };
  assert.deepEqual(await progress(), [[[51, [511]], [52, [521]]], 2, 1]);
  assert.deepEqual((await send('events/reset-module-progress', 'POST', { eventId: 101, moduleId: '51' })).body.data, { eventId: 101, moduleId: 51, resetActivities: 2 });
  assert.deepEqual(await progress(), [[[52, [521]]], 1, 0]);

  assert.deepEqual(await wrong('events/get-progress', 'GET', {}), [400, { eventId: 'The session\'s number is missing' }]);
  assert.deepEqual(await wrong('events/get-progress', 'GET', { eventId: '901' }), [404, 'Event not found']);
  await refused(['events/reset-module-progress', 'POST', { moduleId: 'x' }], 400, { eventId: 'The session\'s number is missing', moduleId: 'The module\'s number isn\'t a number' });
  await refused(['events/reset-module-progress', 'POST', { eventId: 101 }], 400, { moduleId: 'The module\'s number is missing' });
  await refused(['events/reset-module-progress', 'POST', { eventId: 101, moduleId: 951 }], 404, 'Module not found');
});
