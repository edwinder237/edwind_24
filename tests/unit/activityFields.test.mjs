// Run with: node --test tests/unit/activityFields.test.mjs
// The routes of a module's activities, and of the objectives and the checklist of a course, say what they accept.
// Here: what their windows really send is saved, something new comes at the end, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, fillRow, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  store = createSchemaDb({
    courses: [{ id: 10, title: 'Course', sub_organizationId: 1, createdBy: 'user_a', version: '1.0.0' }],
    modules: [{ id: 20, title: 'Module', courseId: 10, published: true }, { id: 21, title: 'Empty', courseId: 10, published: true }],
    activities: [
      fillRow('activities', { id: 30, title: 'First', moduleId: 20, ActivityOrder: 0, contentUrl: 'https://videos.example/1' }),
      fillRow('activities', { id: 31, title: 'Second', moduleId: 20, ActivityOrder: 1 })
    ],
    course_objectives: [],
    module_objectives: [],
    course_checklist_items: [fillRow('course_checklist_items', { id: 50, title: 'Item', courseId: 10, moduleId: 20, itemOrder: 3, participantOnly: true })],
    user: [{ id: 'u-1', workos_user_id: 'user_a', email: 'a@example.test', name: 'A' }]
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };
const names = ['createActivity', 'updateActivity', 'deleteActivity', 'update-activity-order', 'checklist-items', 'course-objectives', 'module-objectives'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/courses/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = (name, method, body = {}, query = {}) => callRoute(routes[name], method, { orgContext, query, body: JSON.parse(JSON.stringify(body)) });
const row = (table, id) => store.tables[table].find((one) => one.id === id);
const last = (table) => store.tables[table].at(-1);
/** The fields that are another one now */
const changed = (was, now) => Object.fromEntries(Object.keys(now).filter((name) => !/^(lastUpdated|updatedAt|updatedBy)$/.test(name) && JSON.stringify(now[name]) !== JSON.stringify(was[name])).map((name) => [name, now[name]]));

// As the window "Add activity" makes it: the place is the number of activities in the module, as the page knows it
const added = (title, place, more) => ({ title, summary: 'Click to edit this activity', content: null, contentUrl: '', duration: 30, activityType: 'video', activityCategory: 'practice', moduleId: 21, ActivityOrder: place, ...more });

test('an activity that is added is saved as its window sends it', async () => {
  const sent = added('New', 0, { contentUrl: 'https://videos.example/2', duration: '45' });
  const res = await send('createActivity', 'POST', sent);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const { ActivityOrder, ...rest } = sent;
  assert.deepEqual(Object.fromEntries(Object.keys(rest).map((name) => [name, last('activities')[name]])), { ...rest, duration: 45 });
  assert.deepEqual([last('activities').activityStatus, last('activities').published], ['draft', false]);
  const bare = await send('createActivity', 'POST', { title: 'Bare', moduleId: '21', duration: 0 });
  const { summary, content, contentUrl, duration, activityType, activityCategory, activityStatus } = bare.body.activity;
  assert.deepEqual({ summary, content, contentUrl, duration, activityType, activityCategory, activityStatus },
    { summary: null, content: null, contentUrl: '', duration: null, activityType: 'exercise', activityCategory: 'practice', activityStatus: 'draft' });
});

test('each new activity comes at the end of its module, and no two have the same place', async () => {
  const places = (moduleId) => store.tables.activities.filter((one) => one.moduleId === moduleId).map((one) => one.ActivityOrder);
  for (const n of [0, 1, 2]) await send('createActivity', 'POST', added(`Activity ${n}`, n));
  assert.deepEqual(places(21), [1, 2, 3]);
  // The page is behind: it knows of none yet
  await send('createActivity', 'POST', added('Late', 0, { moduleId: 20 }));
  assert.deepEqual(places(20), [0, 1, 2]);
  // Some have no place yet: the list shows them behind the others
  row('activities', 30).ActivityOrder = null;
  await send('createActivity', 'POST', added('Last', 9, { moduleId: 20 }));
  assert.deepEqual(places(20), [3, 1, 2, 4]);
});

test('an activity changed in its window, and its notes: the rest stays', async () => {
  const was = structuredClone(row('activities', 30));
  const window = { title: 'Renamed', summary: 'x'.repeat(50_000), duration: 0, activityType: 'lecture', contentUrl: was.contentUrl };
  assert.equal((await send('updateActivity', 'PUT', { id: 30, ...window })).statusCode, 200);
  const { contentUrl: _, ...others } = window;
  assert.deepEqual(changed(was, row('activities', 30)), others);
  for (const [notes, saved] of [['Two\nlines', 'Two\nlines'], ['x'.repeat(90_000), 'x'.repeat(90_000)], ['', null]]) {
    assert.equal((await send('updateActivity', 'PUT', { id: 30, content: notes })).statusCode, 200);
    assert.deepEqual([row('activities', 30).content ?? null, row('activities', 30).title], [saved, 'Renamed']);
  }
  await send('updateActivity', 'PUT', { id: 30, title: '', contentUrl: null, duration: null });
  assert.deepEqual([row('activities', 30).title, row('activities', 30).contentUrl, row('activities', 30).duration], ['Renamed', '', 0], 'an empty title leaves it');
});

test('another order, sent with the whole activities', async () => {
  const shown = [row('activities', 31), row('activities', 30)];
  const res = await send('update-activity-order', 'POST', { moduleId: 20, activities: shown });
  assert.deepEqual([res.statusCode, res.body.activities.map((one) => one.title)], [200, ['Second', 'First']]);
  const twice = await send('update-activity-order', 'POST', { moduleId: 20, activities: [shown[0], shown[0]] });
  assert.deepEqual([twice.statusCode, twice.body.error], [400, 'Each activity may appear only once']);
});

test('an item of the checklist, as its window sends it: added, changed, and emptied', async () => {
  const empty = { title: 'New item', description: '', category: 'general', priority: 'medium', moduleId: null, itemOrder: null, participantOnly: false, courseId: '10' };
  assert.equal((await send('checklist-items', 'POST', empty)).statusCode, 201);
  const { courseId, title, description, category, priority, moduleId, itemOrder, participantOnly } = last('course_checklist_items');
  assert.deepEqual({ courseId, title, description, category, priority, moduleId, itemOrder, participantOnly }, { ...empty, description: null, courseId: 10 });

  const was = structuredClone(row('course_checklist_items', 50));
  const window = { title: 'Changed', description: 'More', category: 'review', priority: 'high', moduleId: 21, itemOrder: 1, participantOnly: false };
  assert.equal((await send('checklist-items', 'PUT', { ...window, courseId: '10' }, { id: '50' })).statusCode, 200);
  assert.deepEqual(changed(was, row('course_checklist_items', 50)), window);
  await send('checklist-items', 'PUT', { ...window, description: '', moduleId: null, itemOrder: null }, { id: '50' });
  assert.deepEqual([row('course_checklist_items', 50).description, row('course_checklist_items', 50).moduleId, row('course_checklist_items', 50).itemOrder], [null, null, null]);
  await send('checklist-items', 'PUT', { title: '', category: null, priority: '', participantOnly: null }, { id: '50' });
  const now = row('course_checklist_items', 50);
  assert.deepEqual([now.title, now.category, now.priority, now.participantOnly], ['Changed', 'review', 'high', false], 'what can\'t be empty stays');
  assert.equal((await send('checklist-items', 'POST', { courseId: 10, title: 'Bare' })).statusCode, 201);
  assert.deepEqual([last('course_checklist_items').category, last('course_checklist_items').priority, last('course_checklist_items').participantOnly], ['general', 'medium', false]);
  assert.equal((await send('checklist-items', 'GET', {}, { courseId: '10' })).body.length, 3);
  assert.equal((await send('checklist-items', 'DELETE', {}, { id: '50' })).statusCode, 200);
  assert.equal(row('course_checklist_items', 50), undefined);
});

for (const [route, table, of, id] of [['course-objectives', 'course_objectives', 'courseId', 10], ['module-objectives', 'module_objectives', 'moduleId', 20]]) {
  test(`${route}: added at the end, changed, deleted`, async () => {
    const list = async () => (await send(route, 'GET', {}, { [of]: String(id) })).body.objectives.map((one) => `${one.objective} ${one.objectiveOrder}`);
    const other = { id: 90, [of]: 99, objective: 'Of another list', objectiveOrder: null };
    store.tables[table].push(other);
    for (const objective of ['One', ' Two ']) assert.equal((await send(route, 'POST', { [of]: id, objective })).statusCode, 201);
    assert.deepEqual(await list(), ['One 1', 'Two 2']);
    const first = store.tables[table].find((one) => one.objective === 'One');
    first.objectiveOrder = null;
    await send(route, 'POST', { [of]: id, objective: 'Three' });
    assert.deepEqual(await list(), ['Two 2', 'One 3', 'Three 4'], 'one without a place is shown last, and the new one comes behind it');
    assert.equal((await send(route, 'PUT', { id: first.id, objective: 'Changed', updatedBy: 'Somebody' })).statusCode, 200);
    assert.deepEqual([first.objective, first.updatedBy], ['Changed', 'user_a'], 'by whom is never what was sent');
    assert.equal((await send(route, 'DELETE', {}, { id: String(first.id) })).statusCode, 200);
    assert.deepEqual(await list(), ['Two 1', 'Three 2']);
    assert.equal(other.objectiveOrder, null, 'another list keeps its places');
  });
}

const NUMBER = (what, field = 'id') => ({ [field]: `The ${what}'s number isn't a number` });
const REFUSED = [
  ['createActivity', 'POST', {}, {}, { moduleId: 'The module\'s number is missing', title: 'The title is missing' }],
  ['createActivity', 'POST', { moduleId: 20, title: 'New', duration: -1, summary: 7 }, {}, { duration: 'The duration is lower than 0', summary: 'The summary can\'t be read' }],
  ['updateActivity', 'PUT', { id: '30x', title: ['a'] }, {}, { ...NUMBER('activity'), title: 'The title can\'t be read' }],
  ['updateActivity', 'PUT', { id: 30, duration: 'an hour' }, {}, { duration: 'The duration isn\'t a number' }],
  ['deleteActivity', 'DELETE', {}, { id: '1e3' }, NUMBER('activity')],
  ['update-activity-order', 'POST', { moduleId: 20 }, {}, { activities: 'The list of activities is missing' }],
  ['update-activity-order', 'POST', { moduleId: 20, activities: [{ id: 30 }, {}] }, {}, { activities: 'The list of activities can\'t be read: an activity can\'t be read: its number is missing' }],
  ['checklist-items', 'GET', {}, { courseId: 'x' }, NUMBER('course', 'courseId')],
  ['checklist-items', 'POST', { courseId: 10, itemOrder: 'first' }, {}, { title: 'The title is missing', itemOrder: 'The order isn\'t a number' }],
  ['checklist-items', 'PUT', { moduleId: 'x' }, { id: '50' }, NUMBER('module', 'moduleId')],
  ['checklist-items', 'DELETE', {}, {}, { id: 'The item\'s number is missing' }],
  ['course-objectives', 'POST', { courseId: 10 }, {}, { objective: 'The objective is missing' }],
  ['module-objectives', 'PUT', { id: 0, objective: 'x' }, {}, NUMBER('objective')]
];

test('a wrong request is refused with a sentence per field, and nothing is written', async () => {
  for (const [name, method, body, query, expected] of REFUSED) {
    const res = await send(name, method, body, query);
    assert.deepEqual([res.statusCode, res.body.details?.fields], [400, expected], `${method} ${name}`);
  }
  assert.deepEqual(store.writes, []);
});
