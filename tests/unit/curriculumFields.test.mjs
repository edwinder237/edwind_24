// Run with: node --test tests/unit/curriculumFields.test.mjs
// The routes of a curriculum, its courses, its topics and its checklist say what they accept.
// Here: what their screens really send is saved, what isn't sent stays, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, fillRow, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ??= 'sk_test_made_up'; // the limit on curriculums is in the subscription code
register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  const own = { sub_organizationId: 1 }; const other = { sub_organizationId: 9 };
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }, { id: 'org-b', title: 'B' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }, { id: 9, title: 'Other', organizationId: 'org-b' }],
    subscriptions: [fillRow('subscriptions', { id: 'sub-a', organizationId: 'org-a', planId: 'plan-a', status: 'active', customLimits: { maxCurriculums: 50 } })],
    subscription_plans: [fillRow('subscription_plans', { id: 'plan-a', planId: 'essential' })],
    projects: [{ id: 5, title: 'Project', ...own }],
    courses: [{ id: 10, title: 'Ten', ...own }, { id: 11, title: 'Eleven', ...own }, { id: 12, title: 'Twelve', ...own }, { id: 90, title: 'Foreign', ...other }],
    curriculums: [{ id: 40, title: 'One', description: 'About one', status: 'active', ...own }, { id: 41, title: 'Empty', status: 'active', ...own }, { id: 42, title: 'In use', ...own }, { id: 49, title: 'Foreign', ...other }],
    curriculum_courses: [{ id: 45, curriculumId: 40, courseId: 10 }, { id: 46, curriculumId: 40, courseId: 11 }],
    project_curriculums: [{ id: 47, projectId: 5, curriculumId: 42 }],
    supportActivities: [{ id: 55, curriculumId: 41, title: 'Visit', activityType: 'other', isActive: true }],
    topics: [{ id: 60, title: 'Safety', ...own }, { id: 61, title: 'Quality', ...own }, { id: 69, title: 'Foreign', ...other }],
    curriculum_topics: [{ id: 65, curriculumId: 40, topicId: 60 }],
    curriculum_checklist_items: [{ id: 70, curriculumId: 40, title: 'Book', description: 'A room', category: 'logistics', priority: 'high', itemOrder: 3 }, { id: 79, curriculumId: 49, title: 'Foreign' }],
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const names = ['add-course', 'remove-course', 'archive', 'create', 'update', 'updateCurriculum', 'delete', 'duplicate', 'fetchSingle', 'checklist-items'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/curriculums/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = async (name, method, body = {}, query = {}) => { const { statusCode: status, body: answer } = await callRoute(routes[name], method, { orgContext, query, body: JSON.parse(JSON.stringify(body)) }); return { status, body: answer }; };
/** What is wrong with it: the sentence of each field, or the one sentence */
const wrong = async (...asked) => { const { status, body } = await send(...asked); return [status, body.details?.fields ?? body.error]; };
const rowOf = (table, id) => store.tables[table].find((one) => one.id === id);
const links = (id) => store.tables.curriculum_courses.filter((one) => one.curriculumId === id).map((one) => one.courseId);
const topics = (id) => store.tables.curriculum_topics.filter((one) => one.curriculumId === id).map((one) => one.topicId);
const IS = 'The curriculum\'s number';

// ---------- the list of curriculums ----------

test('a new curriculum, as its window sends it, and its courses after it', async () => {
  const { status, body } = await send('create', 'POST', { title: ' New ', description: ' What it is for ' });
  assert.deepEqual([status, body.success, body.curriculum.title, body.curriculum.description, body.curriculum.sub_organizationId], [201, true, 'New', 'What it is for', 1]);
  assert.equal((await send('create', 'POST', { title: 'Without', description: '' })).body.curriculum.description, null);
  for (const courseId of [10, '12']) assert.equal((await send('add-course', 'POST', { curriculumId: body.curriculum.id, courseId })).status, 201);
  assert.deepEqual(links(body.curriculum.id), [10, 12]);

  const before = store.tables.curriculums.length;
  for (const [sent, says] of [
    [{}, { title: 'The title is missing' }], [{ title: '' }, { title: 'The title is missing' }], [{ title: '  ' }, 'The title is missing'],
    [{ title: 5 }, { title: 'The title can\'t be read' }], [{ title: 'New', description: ['x'] }, { description: 'The description can\'t be read' }]
  ]) assert.deepEqual(await wrong('create', 'POST', sent), [400, says], JSON.stringify(sent));
  assert.equal(store.tables.curriculums.length, before);
});

test('its title and its description are changed; a description that isn\'t sent stays', async () => {
  const change = async (sent) => { const { status } = await send('update', 'PUT', { id: 40, ...sent }); return [status, rowOf('curriculums', 40).title, rowOf('curriculums', 40).description]; };
  assert.deepEqual(await change({ title: ' Uno ' }), [200, 'Uno', 'About one']);
  assert.deepEqual(await change({ title: 'One', description: ' More about it ' }), [200, 'One', 'More about it']);
  for (const description of ['', '  ', null]) { rowOf('curriculums', 40).description = 'x'; assert.deepEqual(await change({ title: 'One', description }), [200, 'One', null], JSON.stringify(description)); }
  assert.deepEqual(await wrong('update', 'PUT', { id: 40, title: '  ' }), [400, 'The title is missing']);
  assert.deepEqual(await wrong('update', 'PUT', { title: '' }), [400, { id: `${IS} is missing`, title: 'The title is missing' }]);
});

test('into the archive and back, and nothing else', async () => {
  for (const [action, kept] of [['archive', 'archived'], ['restore', 'active']]) {
    assert.deepEqual([(await send('archive', 'PUT', { id: '40', action })).status, rowOf('curriculums', 40).status], [200, kept]);
  }
  for (const [sent, says] of [[{ id: 40 }, 'What to do is missing'], [{ id: 40, action: 'delete' }, 'What to do isn\'t one of: archive, restore']]) assert.deepEqual(await wrong('archive', 'PUT', sent), [400, { action: says }]);
  assert.equal(rowOf('curriculums', 40).status, 'active');
});

test('a curriculum is deleted, but not one that a project uses', async () => {
  const { status, body } = await send('delete', 'DELETE', { id: 42 });
  assert.deepEqual([status, body.code, body.error], [409, 'CONFLICT', 'Cannot delete curriculum. It is currently used in 1 project(s). Please remove the curriculum from those projects first.']);
  assert.equal((await send('delete', 'DELETE', { id: 40 })).status, 200);
  assert.deepEqual([rowOf('curriculums', 40), links(40), Boolean(rowOf('curriculums', 42)), Boolean(rowOf('courses', 10))], [undefined, [], true, true]);
});

// ---------- one curriculum ----------

test('what it has is read and copied by its number', async () => {
  const { body } = await send('fetchSingle', 'POST', { curriculumId: 40 });
  assert.deepEqual([body.curriculum.title, body.curriculum.curriculum_courses.map((one) => one.course.title), body.curriculum.curriculum_topics.map((one) => one.topic.title), body.curriculum.statistics.courseCount], ['One', ['Ten', 'Eleven'], ['Safety'], 2]);
  const copy = (await send('duplicate', 'POST', { id: '40' })).body;
  assert.deepEqual([copy.message, copy.curriculum.title, links(copy.curriculum.id)], ['Curriculum duplicated successfully', 'One (Copy)', [10, 11]]);
});

test('a course goes in once, and out again', async () => {
  assert.deepEqual(await wrong('add-course', 'POST', { curriculumId: 40, courseId: 10 }), [400, 'Course is already assigned to this curriculum']);
  assert.equal((await send('remove-course', 'DELETE', { curriculumId: 40, courseId: '10' })).status, 200);
  assert.deepEqual(links(40), [11]);
  assert.deepEqual(await wrong('remove-course', 'DELETE', { curriculumId: 40, courseId: 10 }), [404, 'Course is not assigned to this curriculum']);
});

test('the topics are saved as the page sends them, with the courses it shows or without them', async () => {
  const page = (id, selectedCourses, selectedTopicIds) => send('updateCurriculum', 'PUT', { id, name: rowOf('curriculums', id).title, description: rowOf('curriculums', id).description, selectedCourses, selectedTopicIds });
  assert.equal((await page(40, [10, 11], [61, 60])).status, 200);
  assert.deepEqual([links(40), topics(40), rowOf('curriculums', 40).description], [[10, 11], [61, 60], 'About one']);

  // A curriculum without courses has topics too
  const { status, body } = await page(41, [], [60]);
  assert.deepEqual([status, body.curriculum.topics.map((one) => one.title), body.curriculum.courseCount, topics(41)], [200, ['Safety'], 0, [60]], JSON.stringify(body));

  // Not sent: the courses stay, also one that somebody else added in the meantime
  await send('add-course', 'POST', { curriculumId: 40, courseId: 12 });
  const kept = structuredClone(store.tables.curriculum_courses);
  for (const selectedCourses of [undefined, null]) assert.equal((await page(40, selectedCourses, [])).status, 200);
  assert.deepEqual([store.tables.curriculum_courses, topics(40)], [kept, []], 'and an empty list of topics takes them all away');
});

test('the courses are saved in the order they are sent; the topics and the description stay when they aren\'t', async () => {
  assert.equal((await send('updateCurriculum', 'PUT', { id: '40', name: 'Uno', selectedCourses: [12, '10'] })).status, 200);
  assert.deepEqual([links(40), topics(40), rowOf('curriculums', 40).title, rowOf('curriculums', 40).description], [[12, 10], [60], 'Uno', 'About one']);
  await send('updateCurriculum', 'PUT', { id: 40, name: 'Uno', description: '', selectedTopicIds: null });
  assert.deepEqual([links(40), topics(40), rowOf('curriculums', 40).description], [[12, 10], [60], null]);
});

test('an empty list doesn\'t take the last courses away, and a list that can\'t be read changes nothing', async () => {
  const before = structuredClone(store.tables);
  for (const [sent, status, says] of [
    [{ selectedCourses: [], selectedTopicIds: [61] }, 400, 'Choose at least one course'],
    [{ name: '' }, 400, { name: 'The name is missing' }],
    [{ selectedCourses: '10' }, 400, { selectedCourses: 'The list of courses can\'t be read' }],
    [{ selectedCourses: [10, 'x'] }, 400, { selectedCourses: 'The list of courses can\'t be read: a course\'s number isn\'t a number' }],
    [{ selectedTopicIds: [null] }, 400, { selectedTopicIds: 'The list of topics can\'t be read: a topic\'s number is missing' }],
    [{ selectedCourses: Array.from({ length: 501 }, () => 10) }, 400, { selectedCourses: 'The list of courses has more than 500 in it' }],
    [{ selectedCourses: [90] }, 404, 'Course not found'],
    [{ selectedTopicIds: [69] }, 404, 'Topic not found'],
  ]) assert.deepEqual(await wrong('updateCurriculum', 'PUT', { id: 40, name: 'Uno', ...sent }), [status, says], JSON.stringify(sent).slice(0, 90));
  assert.deepEqual(store.tables, before);
});

// ---------- its checklist ----------

test('the checklist, as its window sends it', async () => {
  const WINDOW = { curriculumId: 40, title: 'Call the client', description: '', category: 'client_contact', priority: 'low' };
  const { status, body: made } = await send('checklist-items', 'POST', WINDOW);
  assert.deepEqual([status, made.title, made.description, made.category, made.priority, made.itemOrder, made.createdBy], [201, 'Call the client', null, 'client_contact', 'low', 4, 'user_a']);
  const plain = (await send('checklist-items', 'POST', { curriculumId: '41', title: 'Plain', category: '', priority: null })).body;
  assert.deepEqual([plain.category, plain.priority, plain.itemOrder], ['trainer_prep', 'medium', 0]);
  assert.equal((await send('checklist-items', 'POST', { curriculumId: 41, title: 'Third', itemOrder: '7' })).body.itemOrder, 7);
  assert.deepEqual((await send('checklist-items', 'GET', {}, { curriculumId: '40' })).body.map((one) => one.title), ['Book', 'Call the client']);

  const item = () => { const { title, description, category, priority, itemOrder } = rowOf('curriculum_checklist_items', 70); return [title, description, category, priority, itemOrder]; };
  assert.equal((await send('checklist-items', 'PUT', { ...WINDOW, title: 'Book it', description: 'Two rooms', category: 'admin' }, { id: '70' })).status, 200);
  assert.deepEqual(item(), ['Book it', 'Two rooms', 'admin', 'low', 3]);
  await send('checklist-items', 'PUT', { title: '', category: '', priority: '' }, { id: '70' });
  assert.deepEqual(item(), ['Book it', 'Two rooms', 'admin', 'low', 3], 'what an item needs stays');
  await send('checklist-items', 'PUT', { description: '', itemOrder: 0 }, { id: '70' });
  assert.deepEqual(item(), ['Book it', null, 'admin', 'low', 0]);
  assert.equal((await send('checklist-items', 'DELETE', {}, { id: '70' })).status, 200);
  assert.equal(rowOf('curriculum_checklist_items', 70), undefined);

  assert.deepEqual(await wrong('checklist-items', 'POST', { title: '', priority: 3, itemOrder: 'first' }), [400, { curriculumId: `${IS} is missing`, title: 'The title is missing', priority: 'The priority can\'t be read', itemOrder: 'The order isn\'t a number' }]);
  assert.deepEqual(await wrong('checklist-items', 'PUT', { title: 'x' }, { id: '7x' }), [400, { id: 'The item\'s number isn\'t a number' }]);
});

// ---------- which curriculum ----------

const ASKED = [
  ['add-course', 'POST', { curriculumId: 41, courseId: 10 }, { curriculumId: 49, courseId: 90 }],
  ['remove-course', 'DELETE', { curriculumId: 40, courseId: 10 }, { curriculumId: 49, courseId: 90 }],
  ['archive', 'PUT', { id: 40, action: 'archive' }, { id: 49 }],
  ['update', 'PUT', { id: 40, title: 'New' }, { id: 49 }],
  ['updateCurriculum', 'PUT', { id: 40, name: 'New' }, { id: 49 }],
  ['delete', 'DELETE', { id: 40 }, { id: 49 }],
  ['duplicate', 'POST', { id: 40 }, { id: 49 }],
  ['fetchSingle', 'POST', { curriculumId: 40 }, { curriculumId: 49 }],
  ['checklist-items', 'POST', { curriculumId: 40, title: 'New' }, { curriculumId: 49 }],
  ['checklist-items', 'GET', null, { curriculumId: 49 }, { curriculumId: '40' }],
  ['checklist-items', 'PUT', { title: 'New' }, { id: 79 }, { id: '70' }],
  ['checklist-items', 'DELETE', null, { id: 79 }, { id: '70' }],
];

test('a number that isn\'t one is refused with its name, and another organization\'s is answered like one that doesn\'t exist', async () => {
  for (const [name, method, body, foreign, query] of ASKED) {
    for (const [field, theirs] of Object.entries(foreign)) {
      const ask = (value) => (query && field in query ? wrong(name, method, body ?? {}, { ...query, [field]: value }) : wrong(name, method, { ...body, [field]: value }, query));
      const before = structuredClone(store.tables);
      const what = { courseId: 'The course\'s number', curriculumId: IS }[field] ?? (query ? 'The item\'s number' : IS);
      for (const [value, says] of [[undefined, 'is missing'], [null, 'is missing'], ['', 'is missing'], ['12x', 'isn\'t a number'], [-1, 'isn\'t a number'], [1.5, 'isn\'t a number'], [2 ** 31, 'is too large']]) {
        assert.deepEqual(await ask(value), [400, { [field]: `${what} ${says}` }], `${method} ${name} ${field} ${value}`);
      }
      const [no, missing] = [await ask(theirs), await ask(999)];
      assert.deepEqual([no, no[0]], [missing, 404], `${method} ${name} ${field}`);
      assert.deepEqual(store.tables, before, `${method} ${name} ${field}`);
    }
  }
});
