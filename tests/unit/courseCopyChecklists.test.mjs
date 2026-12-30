// Run with: node --test tests/unit/courseCopyChecklists.test.mjs
// A copied course's checklist items point at the copy's own modules, and
// deleting a module removes only its own course's checklist items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const course = { id: 10, sub_organizationId: 1, title: 'Course', version: '1.0.0', currentVersionId: null };
  const copy = { id: 11, sub_organizationId: 1, title: 'Course (Copy)', version: '1.0.0', currentVersionId: null };
  const m1 = { id: 101, courseId: 10, course, title: 'M1', moduleOrder: 0, activities: [] };
  const m2 = { id: 102, courseId: 10, course, title: 'M2', moduleOrder: 1, activities: [] };
  course.modules = [m1, m2];
  const db = {
    courses: model([course, copy]),
    user: model([]), // the course history looks up the signed-in person's name
    modules: model([m1, m2]),
    activities: model([]),
    module_participant_roles: model([]),
    course_audit_logs: model([]),
    course_checklist_items: model([
      { id: 1, courseId: 10, moduleId: 101, title: 'For M1' },
      { id: 2, courseId: 10, moduleId: null, title: 'General' },
      // An item of an earlier copy, still pointing at the original's module
      { id: 3, courseId: 11, moduleId: 101, title: 'Copied before' },
    ]),
  };
  // A course read with its modules and checklist items
  const findCourse = db.courses.findUnique;
  db.courses.findUnique = async (args) => {
    const row = await findCourse(args);
    if (!row || !args.include) return row;
    return {
      ...row,
      modules: db.modules.rows.filter((m) => m.courseId === row.id).map((m) => ({ ...m, activities: m.activities ?? [] })),
      course_checklist_items: db.course_checklist_items.rows.filter((i) => i.courseId === row.id),
    };
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  duplicate: await load('courses/duplicate.js'),
  deleteModule: await load('courses/db-delete-module.js'),
};

test.beforeEach(() => {
  db = buildDb();
});

test('copying a course: its checklist items point at the copy\'s own modules', async () => {
  const res = await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } });
  assert.equal(res.statusCode, 200);
  const newCourse = db.courses.rows.at(-1);
  const newModules = db.modules.rows.filter((m) => m.courseId === newCourse.id);
  const newM1 = newModules.find((m) => m.title === 'M1');
  const copiedItems = db.course_checklist_items.rows.filter((i) => i.courseId === newCourse.id);
  assert.deepEqual(copiedItems.map((i) => [i.title, i.moduleId]), [['For M1', newM1.id], ['General', null]]);
});

test('deleting a module: only its own course\'s checklist items go', async () => {
  const res = await callRoute(routes.deleteModule, 'POST', { orgContext: A, body: { moduleId: 101 } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(db.course_checklist_items.rows.map((i) => i.id).sort(), [2, 3], 'the copy\'s item is kept');
});

test('copying a course: an item linked to another course\'s module gets none in the copy', async () => {
  db.course_checklist_items.rows.push({ id: 4, courseId: 10, moduleId: 999, title: 'Linked elsewhere' });
  const res = await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } });
  assert.equal(res.statusCode, 200);
  const newCourse = db.courses.rows.at(-1);
  const copied = db.course_checklist_items.rows.find((i) => i.courseId === newCourse.id && i.title === 'Linked elsewhere');
  assert.equal(copied.moduleId, null);
});

test('copying a course: activities in one statement; a failing step leaves nothing of the copy', async () => {
  db.modules.rows[0].activities = [{ title: 'A1', ActivityOrder: 0 }];
  db.modules.rows[1].activities = [{ title: 'A2', ActivityOrder: 0 }];
  const activityCalls = [];
  const createMany = db.activities.createMany;
  db.activities.createMany = (args) => { activityCalls.push(args.data.length); return createMany(args); };
  assert.equal((await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } })).statusCode, 200);
  assert.deepEqual(activityCalls, [2], 'both modules\' activities together');

  db = buildDb();
  const counts = () => [db.courses.rows.length, db.modules.rows.length, db.activities.rows.length, db.course_checklist_items.rows.length];
  const before = counts();
  db.course_checklist_items.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } }), /stopped/);
  assert.deepEqual(counts(), before, 'no course, module, activity or item left');
});

test('copying a course: each copied activity lands in the copy of its own module', async () => {
  db.modules.rows[0].activities = [{ title: 'A1 first', ActivityOrder: 0 }, { title: 'A1 second', ActivityOrder: 1 }];
  db.modules.rows[1].activities = [{ title: 'A2 only', ActivityOrder: 0 }];
  assert.equal((await callRoute(routes.duplicate, 'POST', { orgContext: A, body: { id: 10 } })).statusCode, 200);
  const newCourse = db.courses.rows.at(-1);
  const copyOf = (title) => db.modules.rows.find((m) => m.courseId === newCourse.id && m.title === title).id;
  const placed = Object.fromEntries(db.activities.rows.map((a) => [a.title, a.moduleId]));
  assert.deepEqual(placed, { 'A1 first': copyOf('M1'), 'A1 second': copyOf('M1'), 'A2 only': copyOf('M2') });
});
