// Run with: node --test tests/unit/learningUncalled.test.mjs
// Routes no screen calls today still only reach the caller's organisation
// (A: sub-organisations 1, 2): activity order, module duration, and the four
// course version routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, callRoute, transaction } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildDb() {
  const courseA = { id: 10, sub_organizationId: 1, title: 'Own', draftVersionId: null, currentVersionId: 501 };
  const courseA2 = { id: 11, sub_organizationId: 2, title: 'Own 2', draftVersionId: null, currentVersionId: null };
  const courseB = { id: 20, sub_organizationId: 3, title: 'Other', draftVersionId: 602, currentVersionId: 601 };
  const moduleA = { id: 101, courseId: 10, course: courseA, customDuration: 30 };
  const moduleB = { id: 201, courseId: 20, course: courseB, customDuration: 45 };
  const version = (id, course, status) => ({
    id, courseId: course.id, course, version: '1.0.0', status, moduleVersions: [],
    changelogs: [], _count: { enrollee_progress: 0, changelogs: 0, events: 0 },
  });
  const db = {
    courses: model([courseA, courseA2, courseB]),
    modules: model([moduleA, moduleB]),
    activities: model([
      { id: 1001, moduleId: 101, module: moduleA, ActivityOrder: 0 },
      { id: 1002, moduleId: 101, module: moduleA, ActivityOrder: 1 },
      { id: 2001, moduleId: 201, module: moduleB, ActivityOrder: 0 },
    ]),
    course_versions: model([version(501, courseA, 'published'), version(601, courseB, 'published'), version(602, courseB, 'draft')]),
    module_versions: model([]),
    activity_versions: model([]),
    version_changelogs: model([]),
    courses_enrollee_progress: model([]),
  };
  db.$transaction = transaction(db);
  return db;
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  activitiesOrder: await load('courses/db-update-activities-order.js'),
  moduleDuration: await load('courses/updateModuleDuration.js'),
  versions: await load('courses/versions/index.js'),
  version: await load('courses/versions/[id].js'),
  createDraft: await load('courses/versions/create-draft.js'),
  publish: await load('courses/versions/publish.js'),
};

const call = (route, method, args) => callRoute(routes[route], method, { orgContext: A, ...args });
const row = (table, id) => db[table].rows.find((r) => r.id === id);

test.beforeEach(() => {
  db = buildDb();
});

test('db-update-activities-order: own module, only its activities, all together', async () => {
  const own = await call('activitiesOrder', 'POST', { body: { moduleId: '101', newActivitiesOrder: [{ id: 1002 }, { id: 1001 }] } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual([row('activities', 1002).ActivityOrder, row('activities', 1001).ActivityOrder], [0, 1]);

  assert.equal((await call('activitiesOrder', 'POST', { body: { moduleId: 101, newActivitiesOrder: [{ id: 2001 }, { id: 1001 }] } })).statusCode, 404);
  assert.equal((await call('activitiesOrder', 'POST', { body: { moduleId: 201, newActivitiesOrder: [{ id: 2001 }] } })).statusCode, 404);
  assert.equal(row('activities', 2001).ActivityOrder, 0, 'nothing changed');
  assert.equal((await call('activitiesOrder', 'POST', { body: { moduleId: 101 } })).statusCode, 400);
  assert.equal((await call('activitiesOrder', 'POST', { body: { moduleId: 101, newActivitiesOrder: [{ id: 1001 }, { id: 1001 }] } })).statusCode, 400);
});

test('updateModuleDuration: own module only; a whole number or reset', async () => {
  assert.equal((await call('moduleDuration', 'PUT', { body: { moduleId: 201, customDuration: 5 } })).statusCode, 404);
  assert.equal(row('modules', 201).customDuration, 45, 'nothing changed');
  assert.equal((await call('moduleDuration', 'PUT', { body: { moduleId: 101, customDuration: 'ten' } })).statusCode, 400);

  assert.equal((await call('moduleDuration', 'PUT', { body: { moduleId: '101', customDuration: '60' } })).statusCode, 200);
  assert.equal(row('modules', 101).customDuration, 60);
  assert.equal((await call('moduleDuration', 'PUT', { body: { moduleId: 101, customDuration: null } })).statusCode, 200);
  assert.equal(row('modules', 101).customDuration, null);
});

test('versions list and one version: own course only', async () => {
  const own = await call('versions', 'GET', { query: { courseId: '10' } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.body.versions.map((v) => v.id), [501]);
  assert.equal((await call('versions', 'GET', { query: { courseId: '20' } })).statusCode, 404);

  assert.equal((await call('version', 'GET', { query: { id: '501' } })).statusCode, 200);
  assert.equal((await call('version', 'GET', { query: { id: '601' } })).statusCode, 404);
  assert.equal((await call('version', 'GET', { query: { id: '6O1' } })).statusCode, 400);
});

test('create-draft: own course only; the source must be a version of the same course; author from the session', async () => {
  const before = db.course_versions.rows.length;
  assert.equal((await call('createDraft', 'POST', { body: { courseId: 20 } })).statusCode, 404);
  assert.equal((await call('createDraft', 'POST', { body: { courseId: 10, fromVersionId: 601 } })).statusCode, 404, 'another organisation\'s version');
  assert.equal((await call('createDraft', 'POST', { body: { courseId: 11, fromVersionId: 501 } })).statusCode, 404, 'another course\'s version');
  assert.equal(db.course_versions.rows.length, before, 'nothing created');

  const own = await call('createDraft', 'POST', { body: { courseId: 11, userId: 'someone-else' } });
  assert.equal(own.statusCode, 201);
  assert.equal(db.course_versions.rows.at(-1).createdBy, 'user_a');
});

test('publish: a version of an own course only', async () => {
  assert.equal((await call('publish', 'POST', { body: { versionId: 602 } })).statusCode, 404);
  assert.equal(row('course_versions', 602).status, 'draft', 'not published');
  assert.equal((await call('publish', 'POST', { body: { versionId: '60x' } })).statusCode, 400);
});
