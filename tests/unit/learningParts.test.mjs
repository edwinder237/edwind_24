// Run with: node --test tests/unit/learningParts.test.mjs
// Objectives, checklist items and role assignments belong to the organisation
// of their course, module or curriculum. Calls the routes with an in-memory
// database and a request from organisation A (sub-organisations 1, 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

const made = () => ({
  courses: [{ id: 10, sub_organizationId: 1 }, { id: 11, sub_organizationId: 2 }, { id: 20, sub_organizationId: 3 }],
  modules: [{ id: 101, courseId: 10, title: 'A1', moduleOrder: 0 }, { id: 102, courseId: 10, title: 'A2', moduleOrder: 1 }, { id: 111, courseId: 11, title: 'Own, of another course', moduleOrder: 0 }, { id: 201, courseId: 20, title: 'B1', moduleOrder: 0 }],
  curriculums: [{ id: 50, sub_organizationId: 2 }, { id: 60, sub_organizationId: 3 }],
  sub_organization_participant_role: [
    { id: 61, sub_organizationId: 1, isActive: true, title: 'Lead' },
    { id: 62, sub_organizationId: 2, isActive: true, title: 'Coach' },
    { id: 64, sub_organizationId: 1, isActive: false, title: 'Former' },
    { id: 65, sub_organizationId: 1, isActive: true, title: 'Helper' },
    { id: 63, sub_organizationId: 3, isActive: true, title: 'Guest' },
  ],
  course_objectives: [{ id: 1, courseId: 10, objective: 'Own', objectiveOrder: 1 }, { id: 2, courseId: 20, objective: 'Other', objectiveOrder: 1 }],
  module_objectives: [{ id: 1, moduleId: 101, objective: 'Own', objectiveOrder: 1 }, { id: 2, moduleId: 201, objective: 'Other', objectiveOrder: 1 }],
  course_checklist_items: [{ id: 1, courseId: 10, title: 'Own', moduleId: null }, { id: 2, courseId: 20, title: 'Other', moduleId: null }],
  curriculum_checklist_items: [{ id: 1, curriculumId: 50, title: 'Own', itemOrder: 0 }, { id: 2, curriculumId: 60, title: 'Other', itemOrder: 0 }],
  course_participant_roles: [{ id: 1, courseId: 10, roleId: 61, isRequired: true }, { id: 2, courseId: 20, roleId: 63, isRequired: true }],
  module_participant_roles: [{ id: 1, moduleId: 101, roleId: 61, isRequired: true }, { id: 2, moduleId: 201, roleId: 63, isRequired: true }],
});
let store = createSchemaDb(made());
useAsSharedClient(() => store);
register('../helpers/routeLoader.mjs', import.meta.url);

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
const row = (table, id) => store.tables[table].find((r) => r.id === id);

test.beforeEach(() => {
  store = createSchemaDb(made());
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
    const count = store.tables[table].length;
    assert.equal((await call(route, 'POST', { body: { [parentKey]: other, objective: 'X' } })).statusCode, 404);
    assert.equal((await call(route, 'POST', { body: { [parentKey]: own, objective: { a: 1 } } })).statusCode, 400);
    assert.equal(store.tables[table].length, count, 'nothing created');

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
  const count = store.tables.course_checklist_items.length;
  assert.equal((await call('courseChecklist', 'POST', { body: { courseId: 20, title: 'X' } })).statusCode, 404);
  assert.equal((await call('courseChecklist', 'POST', { body: { courseId: 10, title: 'X', moduleId: 201 } })).statusCode, 404, 'module of another organisation');
  assert.equal((await call('courseChecklist', 'POST', { body: { courseId: 10, title: 'X', moduleId: 111 } })).statusCode, 404, 'module of another own course');
  assert.equal(store.tables.course_checklist_items.length, count, 'nothing created');

  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '2' }, body: { title: 'X' } })).statusCode, 404);
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'X', moduleId: 201 } })).statusCode, 404);
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'X', moduleId: 111 } })).statusCode, 404);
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
    assert.deepEqual(list.body.availableRoles.map((r) => r.id), [65, 61], 'active roles of the course\'s sub-organisation');
    assert.equal((await call(route, 'GET', { query: { [parentKey]: String(other) } })).statusCode, 404);

    const count = store.tables[table].length;
    for (const [roleId, why] of [[63, 'another organisation\'s role'], [62, 'another sub-organisation\'s role'], [64, 'an inactive role']]) {
      assert.equal((await call(route, 'POST', { body: { [parentKey]: own, roleId } })).statusCode, 404, why);
    }
    assert.equal((await call(route, 'POST', { body: { [parentKey]: other, roleId: 63 } })).statusCode, 404);
    assert.equal(store.tables[table].length, count, 'nothing created');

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

  const before = JSON.stringify([store.tables.course_participant_roles.length, store.tables.module_participant_roles.length]);
  const good = { type: 'CREATE', entityType: 'module', entityId: 102, roleId: 61 };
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
  assert.equal(JSON.stringify([store.tables.course_participant_roles.length, store.tables.module_participant_roles.length]), before, 'nothing created');
  assert.equal(row('module_participant_roles', 2).isRequired, true, 'nothing changed');

  const ok = await call('bulkRoles', 'POST', { body: { operations: [good, { type: 'DELETE', entityType: 'course', assignmentId: 1 }] } });
  assert.equal(ok.statusCode, 200);
  assert.equal(store.tables.module_participant_roles.at(-1).createdBy, 'user_a');
  assert.equal(row('course_participant_roles', 1), undefined);
});

// ---------- review follow-ups ----------

test('course checklist items: a module equal to the saved one is kept (items of copied courses); not sent leaves it; null clears it', async () => {
  // An item of a copied course still points at the original course's module
  store.tables.course_checklist_items.push({ id: 3, courseId: 10, title: 'Copied', moduleId: 201 });
  const saved = await call('courseChecklist', 'PUT', { query: { id: '3' }, body: { title: 'Edited', moduleId: 201 } });
  assert.equal(saved.statusCode, 200, 'the form sends the saved module with every save');
  assert.equal(row('course_checklist_items', 3).moduleId, 201);
  // Another organisation's module isn't shown, so the form sends it back empty: no change either
  assert.deepEqual([saved.body.moduleId, saved.body.module], [null, null]);
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '3' }, body: { title: 'Again', moduleId: null } })).statusCode, 200);
  assert.deepEqual([row('course_checklist_items', 3).moduleId, row('course_checklist_items', 3).title], [201, 'Again']);
  // Changing it to another course's module is still refused
  row('course_checklist_items', 1).moduleId = 101;
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { moduleId: 201 } })).statusCode, 404);

  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { title: 'No module sent' } })).statusCode, 200);
  assert.equal(row('course_checklist_items', 1).moduleId, 101, 'not sent: left as it is');
  assert.equal((await call('courseChecklist', 'PUT', { query: { id: '1' }, body: { moduleId: null } })).statusCode, 200);
  assert.equal(row('course_checklist_items', 1).moduleId, null, 'null clears it');
});

test('bulk-role-assignments: a failing operation fails the whole request and keeps nothing; repeats refused', async () => {
  const table = store.db.module_participant_roles;
  const { createManyAndReturn } = table;
  table.createManyAndReturn = async () => { throw new Error('stopped'); };
  await assert.rejects(call('bulkRoles', 'POST', { body: { operations: [
    { type: 'DELETE', entityType: 'course', assignmentId: 1 },
    { type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 },
  ] } }), /stopped/);
  assert.ok(row('course_participant_roles', 1), 'the delete before it was undone');
  table.createManyAndReturn = createManyAndReturn;

  for (const operations of [
    [{ type: 'DELETE', entityType: 'course', assignmentId: 1 }, { type: 'UPDATE', entityType: 'course', assignmentId: 1, isRequired: false }],
    [{ type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 }, { type: 'CREATE', entityType: 'module', entityId: '101', roleId: 61 }],
  ]) {
    assert.equal((await call('bulkRoles', 'POST', { body: { operations } })).statusCode, 400, JSON.stringify(operations));
  }
  assert.ok(row('course_participant_roles', 1), 'nothing changed');
});

test('bulk-role-assignments: every change of the screen in one request, each with its result in order, in as many questions as for a few', async () => {
  store.tables.course_participant_roles.push({ id: 3, courseId: 10, roleId: 65, isRequired: true });
  store.tables.module_participant_roles.push({ id: 3, moduleId: 102, roleId: 65, isRequired: true, updatedBy: 'before' });
  const operations = [
    { type: 'UPDATE', entityType: 'module', assignmentId: 3, isRequired: false },
    { type: 'CREATE', entityType: 'module', entityId: 102, roleId: 61 },
    { type: 'UPDATE', entityType: 'course', assignmentId: 3 },
    // Out and in again, in this order or the other
    { type: 'CREATE', entityType: 'course', entityId: 10, roleId: 61, isRequired: false },
    { type: 'DELETE', entityType: 'course', assignmentId: 1 },
  ];
  const res = await call('bulkRoles', 'POST', { body: { operations } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalOperations, 5);
  assert.deepEqual(res.body.results.map(({ operation }) => operation.type), operations.map(({ type }) => type));
  assert.deepEqual(res.body.results.map(({ result }) => (result.deleted ? 'deleted' : [result.roleId, result.role.title, result.isRequired])),
    [[65, 'Helper', false], [61, 'Lead', true], [65, 'Helper', true], [61, 'Lead', false], 'deleted']);
  assert.deepEqual(store.tables.course_participant_roles.filter(({ courseId }) => courseId === 10).map(({ roleId, isRequired }) => [roleId, isRequired]), [[65, true], [61, false]]);
  assert.deepEqual([row('module_participant_roles', 3).updatedBy, row('course_participant_roles', 3).isRequired], ['user_a', true], 'what wasn\'t sent stays');

  // Forty roles more for each module
  const roles = Array.from({ length: 40 }, (_, index) => ({ id: 1000 + index, sub_organizationId: 1, isActive: true, title: `Role ${index}` }));
  store = createSchemaDb({ ...made(), sub_organization_participant_role: [...made().sub_organization_participant_role, ...roles] });
  const many = roles.flatMap(({ id }) => [101, 102].map((entityId) => ({ type: 'CREATE', entityType: 'module', entityId, roleId: id })));
  assert.equal((await call('bulkRoles', 'POST', { body: { operations: many } })).statusCode, 200);
  assert.deepEqual(store.writes.map(({ model, op }) => `${model}.${op}`), ['module_participant_roles.createManyAndReturn']);
  assert.equal(store.tables.module_participant_roles.length, 82);
});

test('bulk-role-assignments: nothing is assigned, changed or taken away in a deleted course', async () => {
  for (const course of store.tables.courses) course.deletedAt = new Date(0);
  const before = structuredClone(store.tables);
  for (const operation of [
    { type: 'CREATE', entityType: 'course', entityId: 10, roleId: 61 }, { type: 'CREATE', entityType: 'module', entityId: 101, roleId: 61 },
    ...['course', 'module'].flatMap((entityType) => [{ type: 'UPDATE', entityType, assignmentId: 1, isRequired: false }, { type: 'DELETE', entityType, assignmentId: 1 }])
  ]) assert.equal((await call('bulkRoles', 'POST', { body: { operations: [operation] } })).statusCode, 404, JSON.stringify(operation));
  assert.deepEqual(store.tables, before);
});

test('bulk-role-assignments: an older link to another organisation\'s role can go, and isn\'t shown or changed', async () => {
  store.tables.course_participant_roles.push({ id: 3, courseId: 10, roleId: 63, isRequired: true });
  assert.deepEqual((await call('bulkRoles', 'GET', { query: { courseId: '10' } })).body.course.assignments.map(({ id }) => id), [1]);
  const change = (more) => call('bulkRoles', 'POST', { body: { operations: [{ type: 'UPDATE', entityType: 'course', assignmentId: 1, isRequired: false }, { entityType: 'course', assignmentId: 3, ...more }] } });
  assert.equal((await change({ type: 'UPDATE', isRequired: false })).statusCode, 404);
  assert.deepEqual([row('course_participant_roles', 1).isRequired, row('course_participant_roles', 3).isRequired], [true, true], 'nothing of the request is kept');
  assert.equal((await change({ type: 'DELETE' })).statusCode, 200);
  assert.deepEqual([row('course_participant_roles', 1).isRequired, row('course_participant_roles', 3)], [false, undefined]);
});

test('objectives: after one is taken out the others are numbered from 1 again, in their order', async () => {
  store.tables.course_objectives.push({ id: 3, courseId: 10, objective: 'Third', objectiveOrder: 7 }, { id: 4, courseId: 10, objective: 'Second', objectiveOrder: 2 }, { id: 5, courseId: 11, objective: 'Of another own course', objectiveOrder: 9 });
  assert.equal((await call('courseObjectives', 'DELETE', { query: { id: '1' } })).statusCode, 200);
  const list = await call('courseObjectives', 'GET', { query: { courseId: '10' } });
  assert.deepEqual(list.body.objectives.map(({ objective, objectiveOrder }) => [objective, objectiveOrder]), [['Second', 1], ['Third', 2]]);
  assert.deepEqual([row('course_objectives', 2).objectiveOrder, row('course_objectives', 5).objectiveOrder], [1, 9], 'another course\'s stay');
});
