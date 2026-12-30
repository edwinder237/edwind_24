// Run with: node --test tests/unit/learningModules.test.mjs
// Calls the module routes with an in-memory database and a request from
// organisation A (sub-organisations 1, 2) or B (3). A module belongs to the
// organisation of its course.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const courseA = { id: 10, sub_organizationId: 1, version: '1.0', authorName: 'Author A' };
  const courseB = { id: 20, sub_organizationId: 3, version: '1.0', authorName: 'Author B' };
  const db = {
    courses: model([courseA, courseB]),
    modules: model([
      { id: 101, courseId: 10, course: courseA, title: 'A1', moduleOrder: 0, level: 'Beginner', customDuration: 30, duration: 30, JSONContent: { a: 1 } },
      { id: 102, courseId: 10, course: courseA, title: 'A2', moduleOrder: 1, level: 'Beginner', customDuration: null, duration: null, JSONContent: {} },
      { id: 201, courseId: 20, course: courseB, title: 'B1', moduleOrder: 0, level: 'Beginner', customDuration: 45, duration: 45, JSONContent: { b: 1 } },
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
  level: await load('courses/update-module-level.js'),
  content: await load('courses/db-update-module-content.js'),
  create: await load('courses/db-create-module.js'),
  order: await load('courses/update-module-order.js'),
  clearDuration: await load('courses/clear-duration-override.js'),
  list: await load('courses/getModulesWithActivities.js'),
};

const moduleRow = (id) => db.modules.rows.find((m) => m.id === id);

test.beforeEach(() => {
  db = buildDb();
});

test('update-module-level (PUT): own module only, ids strict', async () => {
  const own = await callRoute(routes.level, 'PUT', { orgContext: A, body: { moduleId: 101, level: 'Advanced' } });
  assert.equal(own.statusCode, 200);
  assert.equal(moduleRow(101).level, 'Advanced');

  assert.equal((await callRoute(routes.level, 'PUT', { orgContext: A, body: { moduleId: 201, level: 'Advanced' } })).statusCode, 404);
  assert.equal(moduleRow(201).level, 'Beginner', 'nothing changed');
  assert.equal((await callRoute(routes.level, 'PUT', { orgContext: A, body: { moduleId: '101x', level: 'Advanced' } })).statusCode, 400);
  assert.equal((await callRoute(routes.level, 'PUT', { orgContext: A, body: { moduleId: 101, level: 'Expert' } })).statusCode, 400);
});

test('db-update-module-content (POST): own module only, content is one object', async () => {
  const own = await callRoute(routes.content, 'POST', { orgContext: A, body: { selectedModuleId: 101, editedJSON: { blocks: [] } } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(moduleRow(101).JSONContent, { blocks: [] });

  assert.equal((await callRoute(routes.content, 'POST', { orgContext: A, body: { selectedModuleId: 201, editedJSON: { blocks: [] } } })).statusCode, 404);
  assert.deepEqual(moduleRow(201).JSONContent, { b: 1 }, 'nothing changed');
  for (const editedJSON of [undefined, null, 'text', [1]]) {
    assert.equal((await callRoute(routes.content, 'POST', { orgContext: A, body: { selectedModuleId: 101, editedJSON } })).statusCode, 400);
  }
  assert.equal((await callRoute(routes.content, 'POST', { orgContext: A, body: { selectedModuleId: '1 01', editedJSON: {} } })).statusCode, 400);
});

test('db-create-module (POST): only into an own course', async () => {
  const own = await callRoute(routes.create, 'POST', { orgContext: A, body: { module: { title: 'New', courseId: '10' } } });
  assert.equal(own.statusCode, 200);
  assert.equal(own.body.module.courseId, 10);

  const before = db.modules.rows.length;
  assert.equal((await callRoute(routes.create, 'POST', { orgContext: A, body: { module: { title: 'New', courseId: 20 } } })).statusCode, 404);
  assert.equal((await callRoute(routes.create, 'POST', { orgContext: A, body: { module: { title: 'New', courseId: '10; x' } } })).statusCode, 400);
  assert.equal((await callRoute(routes.create, 'POST', { orgContext: A, body: {} })).statusCode, 400);
  assert.equal(db.modules.rows.length, before, 'nothing created');
});

test('update-module-order (POST): own course, only its modules, all or nothing', async () => {
  const own = await callRoute(routes.order, 'POST', { orgContext: A, body: { courseId: 10, modules: [{ id: 102 }, { id: 101 }] } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual([moduleRow(102).moduleOrder, moduleRow(101).moduleOrder], [0, 1]);

  // A module of another organisation's course in the list
  const mixed = await callRoute(routes.order, 'POST', { orgContext: A, body: { courseId: 10, modules: [{ id: 201 }, { id: 101 }] } });
  assert.equal(mixed.statusCode, 404);
  assert.equal(moduleRow(201).moduleOrder, 0, 'nothing changed');
  assert.equal(moduleRow(101).moduleOrder, 1, 'nothing changed');

  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { courseId: 20, modules: [{ id: 201 }] } })).statusCode, 404);
  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { courseId: 10, modules: [{ id: 'x' }] } })).statusCode, 400);
  assert.equal((await callRoute(routes.order, 'POST', { orgContext: A, body: { courseId: 10, modules: [{ id: 101 }, { id: 101 }] } })).statusCode, 400);
});

test('clear-duration-override (POST): own module only', async () => {
  assert.equal((await callRoute(routes.clearDuration, 'POST', { orgContext: A, body: { moduleId: 201 } })).statusCode, 404);
  assert.equal(moduleRow(201).customDuration, 45, 'nothing changed');
  assert.equal((await callRoute(routes.clearDuration, 'POST', { orgContext: A, body: { moduleId: '1e2' } })).statusCode, 400);

  const own = await callRoute(routes.clearDuration, 'POST', { orgContext: A, body: { moduleId: '101' } });
  assert.equal(own.statusCode, 200);
  assert.equal(moduleRow(101).customDuration, null);
});

test('getModulesWithActivities (GET): own course only', async () => {
  const own = await callRoute(routes.list, 'GET', { orgContext: A, query: { courseId: '10' } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.body.modules.map((m) => m.id), [101, 102]);

  assert.equal((await callRoute(routes.list, 'GET', { orgContext: A, query: { courseId: '20' } })).statusCode, 404);
  assert.equal((await callRoute(routes.list, 'GET', { orgContext: A, query: { courseId: '10abc' } })).statusCode, 400);
});

test('db-create-module (POST): wrong field types answer 400, nothing created', async () => {
  const before = db.modules.rows.length;
  for (const bad of [
    { title: { a: 1 } }, { title: '' }, { summary: 5 }, { JSONContent: 'text' }, { JSONContent: [1] },
    { duration: 'ten' }, { duration: -5 }, { published: 'yes' }, { moduleStatus: ['x'] }, { moduleOrder: 1.5 },
  ]) {
    const res = await callRoute(routes.create, 'POST', { orgContext: A, body: { module: { title: 'New', courseId: 10, ...bad } } });
    assert.equal(res.statusCode, 400, JSON.stringify(bad));
  }
  assert.equal(db.modules.rows.length, before, 'nothing created');

  // What the screen sends
  const ok = await callRoute(routes.create, 'POST', { orgContext: A, body: { module: {
    title: 'New Module', summary: 'Sample Summary', content: 'Sample Content', JSONContent: { blocks: [] },
    customDuration: 60, published: true, moduleStatus: 'active', backgroundImg: null, courseId: 10, moduleOrder: 3,
  } } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.module.moduleOrder, 3);
});

test('db-create-module (POST): the duration is saved whether sent as customDuration (the screen) or duration', async () => {
  const create = (fields) => callRoute(routes.create, 'POST', { orgContext: A, body: { module: { title: 'New', courseId: 10, ...fields } } });
  assert.equal((await create({ customDuration: 60 })).body.module.customDuration, 60);
  assert.equal((await create({ duration: '45' })).body.module.customDuration, 45);
  assert.equal((await create({})).body.module.customDuration, null);
  assert.equal((await create({ customDuration: 'ten' })).statusCode, 400);
  assert.equal((await create({ customDuration: 30, duration: 'x' })).statusCode, 400, 'both names checked');
});
