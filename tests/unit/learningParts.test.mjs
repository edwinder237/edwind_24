// Run with: node --test tests/unit/learningParts.test.mjs
// Objectives, checklist items and role assignments belong to the organisation
// of their course, module or curriculum. Calls the routes with an in-memory
// database and a request from organisation A (sub-organisations 1, 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const courseA = { id: 10, sub_organizationId: 1 };
  const courseB = { id: 20, sub_organizationId: 3 };
  const moduleA = { id: 101, courseId: 10, course: courseA, title: 'A1', moduleOrder: 0 };
  const moduleB = { id: 201, courseId: 20, course: courseB, title: 'B1', moduleOrder: 0 };
  const curriculumA = { id: 50, sub_organizationId: 2 };
  const curriculumB = { id: 60, sub_organizationId: 3 };
  const roleA = { id: 61, sub_organizationId: 1, isActive: true, title: 'Lead' };
  const roleA2 = { id: 62, sub_organizationId: 2, isActive: true, title: 'Coach' };
  const roleOff = { id: 64, sub_organizationId: 1, isActive: false, title: 'Former' };
  const roleB = { id: 63, sub_organizationId: 3, isActive: true, title: 'Guest' };
  courseA.modules = [moduleA];
  courseB.modules = [moduleB];
  const db = {
    courses: model([courseA, courseB]),
    modules: model([moduleA, moduleB]),
    curriculums: model([curriculumA, curriculumB]),
    sub_organization_participant_role: model([roleA, roleA2, roleOff, roleB]),
    course_objectives: model([
      { id: 1, courseId: 10, course: courseA, objective: 'Own', objectiveOrder: 1 },
      { id: 2, courseId: 20, course: courseB, objective: 'Other', objectiveOrder: 1 },
    ]),
    module_objectives: model([
      { id: 1, moduleId: 101, module: moduleA, objective: 'Own', objectiveOrder: 1 },
      { id: 2, moduleId: 201, module: moduleB, objective: 'Other', objectiveOrder: 1 },
    ]),
    course_checklist_items: model([
      { id: 1, courseId: 10, course: courseA, title: 'Own', moduleId: null },
      { id: 2, courseId: 20, course: courseB, title: 'Other', moduleId: null },
    ]),
    curriculum_checklist_items: model([
      { id: 1, curriculumId: 50, curriculum: curriculumA, title: 'Own', itemOrder: 0 },
      { id: 2, curriculumId: 60, curriculum: curriculumB, title: 'Other', itemOrder: 0 },
    ]),
    course_participant_roles: model([
      { id: 1, courseId: 10, course: courseA, roleId: 61, role: roleA, isRequired: true },
      { id: 2, courseId: 20, course: courseB, roleId: 63, role: roleB, isRequired: true },
    ]),
    module_participant_roles: model([
      { id: 1, moduleId: 101, module: moduleA, roleId: 61, role: roleA, isRequired: true },
      { id: 2, moduleId: 201, module: moduleB, roleId: 63, role: roleB, isRequired: true },
    ]),
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  courseObjectives: await load('courses/course-objectives.js'),
  moduleObjectives: await load('courses/module-objectives.js'),
  courseChecklist: await load('courses/checklist-items.js'),
  curriculumChecklist: await load('curriculums/checklist-items.js'),
  courseRoles: await load('courses/manage-role-assignments.js'),
  moduleRoles: await load('courses/manage-module-role-assignments.js'),
  bulkRoles: await load('courses/bulk-role-assignments.js'),
};

const call = (route, method, args) => callRoute(routes[route], method, { orgContext: A, ...args });
const row = (table, id) => db[table].rows.find((r) => r.id === id);

test.beforeEach(() => {
  db = buildDb();
});

for (const [route, table, parentKey, own, other] of [
  ['courseObjectives', 'course_objectives', 'courseId', 10, 20],
  ['moduleObjectives', 'module_objectives', 'moduleId', 101, 201],
]) {
  test(`${route}: own ${parentKey} only; author from the session`, async () => {
    assert.equal((await call(route, 'GET', { query: { [parentKey]: String(own) } })).statusCode, 200);
    assert.equal((await call(route, 'GET', { query: { [parentKey]: String(other) } })).statusCode, 404);
    assert.equal((await call(route, 'GET', { query: { [parentKey]: `${own}x` } })).statusCode, 400);

    const created = await call(route, 'POST', { body: { [parentKey]: own, objective: ' New ', createdBy: 'someone-else' } });
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.objective.createdBy, 'user_a');
    const count = db[table].rows.length;
    assert.equal((await call(route, 'POST', { body: { [parentKey]: other, objective: 'X' } })).statusCode, 404);
    assert.equal((await call(route, 'POST', { body: { [parentKey]: own, objective: { a: 1 } } })).statusCode, 400);
    assert.equal(db[table].rows.length, count, 'nothing created');

    assert.equal((await call(route, 'PUT', { body: { id: 2, objective: 'X' } })).statusCode, 404);
    assert.equal(row(table, 2).objective, 'Other', 'nothing changed');
    const updated = await call(route, 'PUT', { body: { id: 1, objective: 'Changed', updatedBy: 'someone-else' } });
    assert.equal(updated.statusCode, 200);
    assert.equal(row(table, 1).updatedBy, 'user_a');

    assert.equal((await call(route, 'DELETE', { query: { id: '2' } })).statusCode, 404);
    assert.ok(row(table, 2), 'not deleted');
    assert.equal((await call(route, 'DELETE', { query: { id: '1' } })).statusCode, 200);
  });
}

test('course checklist items: own course only; an item\'s module must be of its course', async () => {
  assert.equal((await call('courseChecklist', 'GET', { query: { courseId: '10' } })).statusCode, 200);
  assert.equal((await call('courseChecklist', 'GET', { query: { courseId: '20' } })).statusCode, 404);

  const created = await call('courseChecklist', 'POST', { body: { courseId: 10, title: 'New', moduleId: 101 } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.createdBy, 'user_a');
  const count = db.course_checklist_items.rows.length;
  assert.equal((await call('courseChecklist', 'POST', { body: { courseId: 20, title: 'X' } })).statusCode, 404);
  assert.equal((await call('courseChecklist', 'POST', { body: { courseId: 10, title: 'X', moduleId: 201 } })).statusCode, 404, 'module of another course');
  assert.equal(db.course_checklist_items.rows.length, count, 'nothing created');

  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '2' }, body: { title: 'X' } })).statusCode, 404);
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'X', moduleId: 201 } })).statusCode, 404);
  assert.equal(row('course_checklist_items', 1).title, 'Own', 'nothing changed');
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'Changed' } })).statusCode, 200);

  assert.equal((await call('courseChecklist', 'DELETE', { query: { id: '2' } })).statusCode, 404);
  assert.ok(row('course_checklist_items', 2), 'not deleted');
  assert.equal((await call('courseChecklist', 'DELETE', { query: { id: '1x' } })).statusCode, 400);
});

test('curriculum checklist items: own curriculum only; author from the session', async () => {
  assert.equal((await call('curriculumChecklist', 'GET', { query: { curriculumId: '50' } })).statusCode, 200);
  assert.equal((await call('curriculumChecklist', 'GET', { query: { curriculumId: '60' } })).statusCode, 404);

  const created = await call('curriculumChecklist', 'POST', { body: { curriculumId: 50, title: 'New', createdBy: 'someone-else' } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.createdBy, 'user_a');
  assert.equal((await call('curriculumChecklist', 'POST', { body: { curriculumId: 60, title: 'X' } })).statusCode, 404);

  assert.equal((await call('curriculumChecklist', 'PUT', { query: { id: '2' }, body: { title: 'X' } })).statusCode, 404);
  assert.equal(row('curriculum_checklist_items', 2).title, 'Other', 'nothing changed');
  assert.equal((await call('curriculumChecklist', 'DELETE', { query: { id: '2' } })).statusCode, 404);
  assert.ok(row('curriculum_checklist_items', 2), 'not deleted');
  assert.equal((await call('curriculumChecklist', 'DELETE', { query: { id: '1' } })).statusCode, 200);
});

for (const [route, table, parentKey, own, other] of [
  ['courseRoles', 'course_participant_roles', 'courseId', 10, 20],
  ['moduleRoles', 'module_participant_roles', 'moduleId', 101, 201],
]) {
  test(`${route}: own ${parentKey} only; an active role of the same sub-organisation`, async () => {
    const list = await call(route, 'GET', { query: { [parentKey]: String(own) } });
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.body.availableRoles.map((r) => r.id), [61], 'active roles of the course\'s sub-organisation');
    assert.equal((await call(route, 'GET', { query: { [parentKey]: String(other) } })).statusCode, 404);

    const count = db[table].rows.length;
    for (const [roleId, why] of [[63, 'another organisation\'s role'], [62, 'another sub-organisation\'s role'], [64, 'an inactive role']]) {
      assert.equal((await call(route, 'POST', { body: { [parentKey]: own, roleId } })).statusCode, 404, why);
    }
    assert.equal((await call(route, 'POST', { body: { [parentKey]: other, roleId: 63 } })).statusCode, 404);
    assert.equal(db[table].rows.length, count, 'nothing created');

    assert.equal((await call(route, 'PUT', { body: { id: 2, isRequired: false } })).statusCode, 404);
    assert.equal(row(table, 2).isRequired, true, 'nothing changed');
    assert.equal((await call(route, 'PUT', { body: { id: 1 } })).statusCode, 200);
    assert.equal(row(table, 1).isRequired, true, 'no value given: unchanged');
    assert.equal(row(table, 1).updatedBy, 'user_a');

    assert.equal((await call(route, 'DELETE', { query: { id: '2' } })).statusCode, 404);
    assert.ok(row(table, 2), 'not deleted');
    assert.equal((await call(route, 'DELETE', { query: { id: '1' } })).statusCode, 200);
  });
}

test('bulk-role-assignments: own course only; every operation checked before any runs', async () => {
  assert.equal((await call('bulkRoles', 'GET', { query: { courseId: '10' } })).statusCode, 200);
  assert.equal((await call('bulkRoles', 'GET', { query: { courseId: '20' } })).statusCode, 404);
  assert.equal((await call('bulkRoles', 'GET', { query: { courseId: '1O' } })).statusCode, 400);

  const before = JSON.stringify([db.course_participant_roles.rows.length, db.module_participant_roles.rows.length]);
  const good = { type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 };
  for (const [bad, status] of [
    [{ type: 'DELETE', entityType: 'course', assignmentId: 2 }, 404],
    [{ type: 'UPDATE', entityType: 'module', assignmentId: 2, isRequired: false }, 404],
    [{ type: 'CREATE', entityType: 'course', entityId: 20, roleId: 63 }, 404],
    [{ type: 'CREATE', entityType: 'course', entityId: 10, roleId: 62 }, 404],
    [{ type: 'CREATE', entityType: 'course', entityId: 10, roleId: 64 }, 404],
    [{ type: 'DROP', entityType: 'course', assignmentId: 1 }, 400],
    [{ type: 'DELETE', entityType: 'project', assignmentId: 1 }, 400],
  ]) {
    const res = await call('bulkRoles', 'POST', { body: { operations: [good, bad] } });
    assert.equal(res.statusCode, status, JSON.stringify(bad));
  }
  assert.equal(JSON.stringify([db.course_participant_roles.rows.length, db.module_participant_roles.rows.length]), before, 'nothing created');
  assert.equal(row('module_participant_roles', 2).isRequired, true, 'nothing changed');

  const ok = await call('bulkRoles', 'POST', { body: { operations: [good, { type: 'DELETE', entityType: 'course', assignmentId: 1 }] } });
  assert.equal(ok.statusCode, 200);
  assert.equal(db.module_participant_roles.rows.at(-1).createdBy, 'user_a');
  assert.equal(row('course_participant_roles', 1), undefined);
});

// ---------- review follow-ups ----------

test('course checklist items: a module equal to the saved one is kept (items of copied courses); not sent leaves it; null clears it', async () => {
  // An item of a copied course still points at the original course's module
  db.course_checklist_items.rows.push({ id: 3, courseId: 10, course: row('courses', 10), title: 'Copied', moduleId: 201 });
  const saved = await call('courseChecklist', 'PUT', { query: { id: '3' }, body: { title: 'Edited', moduleId: 201 } });
  assert.equal(saved.statusCode, 200, 'the form sends the saved module with every save');
  assert.equal(row('course_checklist_items', 3).moduleId, 201);
  // Changing it to another course's module is still refused
  row('course_checklist_items', 1).moduleId = 101;
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { moduleId: 201 } })).statusCode, 404);

  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'No module sent' } })).statusCode, 200);
  assert.equal(row('course_checklist_items', 1).moduleId, 101, 'not sent: left as it is');
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { moduleId: null } })).statusCode, 200);
  assert.equal(row('course_checklist_items', 1).moduleId, null, 'null clears it');
});

test('bulk-role-assignments: a failing operation fails the whole request and keeps nothing; repeats refused', async () => {
  const createModuleRole = db.module_participant_roles.create;
  db.module_participant_roles.create = async () => { throw new Error('stopped'); };
  await assert.rejects(call('bulkRoles', 'POST', { body: { operations: [
    { type: 'DELETE', entityType: 'course', assignmentId: 1 },
    { type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 },
  ] } }), /stopped/);
  assert.ok(row('course_participant_roles', 1), 'the delete before it was undone');
  db.module_participant_roles.create = createModuleRole;

  for (const operations of [
    [{ type: 'DELETE', entityType: 'course', assignmentId: 1 }, { type: 'UPDATE', entityType: 'course', assignmentId: 1, isRequired: false }],
    [{ type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 }, { type: 'CREATE', entityType: 'module', entityId: '101', roleId: 61 }],
  ]) {
    assert.equal((await call('bulkRoles', 'POST', { body: { operations } })).statusCode, 400, JSON.stringify(operations));
  }
  assert.ok(row('course_participant_roles', 1), 'nothing changed');
});
