// Run with: node --test tests/unit/learningActivities.test.mjs
// Calls the activity routes with an in-memory database and a request from
// organisation A (sub-organisations 1, 2). An activity belongs to the
// organisation of its module's course.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const courseA = { id: 10, sub_organizationId: 1, version: '1.0.0', authorName: 'Author A' };
  const courseB = { id: 20, sub_organizationId: 3, version: '1.0.0', authorName: 'Author B' };
  const moduleA = { id: 101, courseId: 10, course: courseA };
  const moduleA2 = { id: 102, courseId: 10, course: courseA };
  const moduleB = { id: 201, courseId: 20, course: courseB };
  const db = {
    courses: model([courseA, courseB]),
    user: model([]), // the course history looks up the signed-in person's name
    modules: model([moduleA, moduleA2, moduleB]),
    activities: model([
      { id: 1001, moduleId: 101, module: moduleA, title: 'A1', ActivityOrder: 0, duration: 10 },
      { id: 1002, moduleId: 101, module: moduleA, title: 'A2', ActivityOrder: 1, duration: 10 },
      { id: 1003, moduleId: 102, module: moduleA2, title: 'A3', ActivityOrder: 0, duration: 10 },
      { id: 2001, moduleId: 201, module: moduleB, title: 'B1', ActivityOrder: 0, duration: 10 },
    ]),
    course_audit_logs: model([]),
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  create: await load('courses/createActivity.js'),
  update: await load('courses/updateActivity.js'),
  remove: await load('courses/deleteActivity.js'),
  order: await load('courses/update-activity-order.js'),
};

const activity = (id) => db.activities.rows.find((a) => a.id === id);

test.beforeEach(() => {
  db = buildDb();
});

test('createActivity (POST): only into a module of an own course', async () => {
  const own = await callRoute(routes.create, 'POST', { orgContext: A, body: { title: 'New', moduleId: '101' } });
  assert.equal(own.statusCode, 201);
  assert.equal(own.body.activity.moduleId, 101);

  const before = db.activities.rows.length;
  assert.equal((await callRoute(routes.create, 'POST', { orgContext: A, body: { title: 'New', moduleId: 201 } })).statusCode, 404);
  assert.equal((await callRoute(routes.create, 'POST', { orgContext: A, body: { title: 'New', moduleId: '101abc' } })).statusCode, 400);
  assert.equal(db.activities.rows.length, before, 'nothing created');
});

test('updateActivity (PUT): own activity only, ids strict', async () => {
  const own = await callRoute(routes.update, 'PUT', { orgContext: A, body: { id: 1001, title: 'Renamed' } });
  assert.equal(own.statusCode, 200);
  assert.equal(activity(1001).title, 'Renamed');

  assert.equal((await callRoute(routes.update, 'PUT', { orgContext: A, body: { id: 2001, title: 'X' } })).statusCode, 404);
  assert.equal(activity(2001).title, 'B1', 'nothing changed');
  assert.equal(db.courses.rows[1].version, '1.0.0', 'other course version not bumped');
  assert.equal((await callRoute(routes.update, 'PUT', { orgContext: A, body: { id: '1001x', title: 'X' } })).statusCode, 400);
});

test('deleteActivity (DELETE): own activity only', async () => {
  assert.equal((await callRoute(routes.remove, 'DELETE', { orgContext: A, query: { id: '2001' } })).statusCode, 404);
  assert.ok(activity(2001), 'not deleted');
  assert.equal((await callRoute(routes.remove, 'DELETE', { orgContext: A, query: { id: '1e3' } })).statusCode, 400);

  const own = await callRoute(routes.remove, 'DELETE', { orgContext: A, query: { id: '1002' } });
  assert.equal(own.statusCode, 200);
  assert.equal(activity(1002), undefined);
});

test('update-activity-order (POST): own module, only its activities, all or nothing', async () => {
  const own = await callRoute(routes.order, 'POST', { orgContext: A, body: { moduleId: 101, activities: [{ id: 1002 }, { id: 1001 }] } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual([activity(1002).ActivityOrder, activity(1001).ActivityOrder], [0, 1]);

  // Another organisation's activity, or another module's, in the list
  for (const id of [2001, 1003]) {
    const mixed = await callRoute(routes.order, 'POST', { orgContext: A, body: { moduleId: 101, activities: [{ id }, { id: 1001 }] } });
    assert.equal(mixed.statusCode, 404);
  }
  assert.deepEqual([activity(2001).ActivityOrder, activity(1003).ActivityOrder, activity(1001).ActivityOrder], [0, 0, 1], 'nothing changed');

  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { moduleId: 201, activities: [{ id: 2001 }] } })).statusCode, 404);
  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { moduleId: 101, activities: [{ id: '1001 ' }] } })).statusCode, 400);
  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { moduleId: 101, activities: [{ id: 1001 }, { id: 1001 }] } })).statusCode, 400);
});
