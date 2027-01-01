// Run with: node --test tests/unit/courseCopyChecklists.test.mjs
// A copied course's checklist items point at the copy's own modules, and
// deleting a module removes only its own course's checklist items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient, stepsOfTransactions } from '../helpers/schemaDb.mjs';

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

const made = () => ({
  courses: [{ id: 10, sub_organizationId: 1, title: 'Course', version: '1.0.0' }, { id: 11, sub_organizationId: 1, title: 'Course (Copy)', version: '1.0.0' }],
  modules: [{ id: 102, courseId: 10, title: 'M2', moduleOrder: 2, customDuration: 30 }, { id: 101, courseId: 10, title: 'M1', moduleOrder: 1 }],
  activities: [],
  course_checklist_items: [
    { id: 1, courseId: 10, moduleId: 101, title: 'For M1' },
    { id: 2, courseId: 10, moduleId: null, title: 'General' },
    // An item of an earlier copy, still pointing at the original's module
    { id: 3, courseId: 11, moduleId: 101, title: 'Copied before' },
  ],
});
let store = createSchemaDb(made());
useAsSharedClient(() => store);
register('../helpers/routeLoader.mjs', import.meta.url);

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  duplicate: await load('courses/duplicate.js'),
  deleteModule: await load('courses/db-delete-module.js'),
};

test.beforeEach(() => {
  store = createSchemaDb(made());
});
/** The rows of the newest course */
const ofTheCopy = (table) => store.tables[table].filter(({ courseId }) => courseId === store.tables.courses.at(-1).id);
const activities = (...rows) => store.tables.activities.push(...rows.map(([id, moduleId, title, ActivityOrder]) => ({ id, moduleId, title, ActivityOrder })));

test('copying a course: its checklist items point at the copy\'s own modules', async () => {
  const res = await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } });
  assert.equal(res.statusCode, 200);
  const modules = ofTheCopy('modules');
  assert.deepEqual(modules.map(({ title, moduleOrder, customDuration }) => [title, moduleOrder, customDuration]).sort(), [['M1', 1, null], ['M2', 2, null]], 'a duration set by hand stays behind');
  assert.deepEqual(ofTheCopy('course_checklist_items').map((i) => [i.title, i.moduleId]), [['For M1', modules.find(({ title }) => title === 'M1').id], ['General', null]]);
  assert.deepEqual([res.body.course.moduleCount, res.body.course.checklistCount, res.body.course.modules.length], [2, 2, 2]);
});

test('deleting a module: only its own course\'s checklist items go', async () => {
  const res = await callRoute(routes.deleteModule, 'POST', { orgContext: A, body: { moduleId: 101 } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(store.tables.course_checklist_items.map((i) => i.id).sort(), [2, 3], 'the copy\'s item is kept');
});

test('copying a course: an item linked to another course\'s module gets none in the copy', async () => {
  store.tables.modules.push({ id: 999, courseId: 11, title: 'Elsewhere' });
  store.tables.course_checklist_items.push({ id: 4, courseId: 10, moduleId: 999, title: 'Linked elsewhere' });
  const res = await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } });
  assert.equal(res.statusCode, 200);
  assert.equal(ofTheCopy('course_checklist_items').find((i) => i.title === 'Linked elsewhere').moduleId, null);
});

test('copying a course: its modules in one statement and its activities in one; a failing step leaves nothing of the copy', async () => {
  activities([1, 101, 'A1', 1], [2, 102, 'A2', 1]);
  const before = structuredClone(store.tables);
  const together = stepsOfTransactions(store.db);
  assert.equal((await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } })).statusCode, 200);
  const many = store.writes.filter(({ op }) => /^createMany/.test(op));
  assert.deepEqual(many.map(({ model }) => model), ['modules', 'activities', 'course_checklist_items']);
  const [steps, ...more] = together.map((one) => one.map(([step]) => step).filter((step) => /\.create/.test(step)));
  assert.deepEqual([steps, more], [['courses.create', 'modules.createManyAndReturn', 'activities.createMany', 'course_checklist_items.createMany'], []], 'in one transaction');

  store = createSchemaDb(before);
  const { createMany } = store.db.course_checklist_items;
  store.db.course_checklist_items.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } }), /stopped/);
  store.db.course_checklist_items.createMany = createMany;
  assert.deepEqual(store.tables, before, 'no course, module, activity or item left');
});

test('copying a course: each copied activity lands in the copy of its own module; one without modules is copied too', async () => {
  activities([1, 101, 'A1 first', 1], [2, 102, 'A2 only', 1], [3, 101, 'A1 second', 2]);
  assert.equal((await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } })).statusCode, 200);
  const copyOf = (title) => ofTheCopy('modules').find((m) => m.title === title).id;
  const placed = Object.fromEntries(store.tables.activities.filter(({ id }) => id > 3).map((a) => [a.title, a.moduleId]));
  assert.deepEqual(placed, { 'A1 first': copyOf('M1'), 'A1 second': copyOf('M1'), 'A2 only': copyOf('M2') });

  const empty = await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 11 } });
  assert.deepEqual([empty.statusCode, empty.body.course.moduleCount], [200, 0]);
});
