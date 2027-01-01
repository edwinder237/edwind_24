// Run with: node --test tests/unit/curriculumSurveys.test.mjs
// Curriculum surveys belong to the organisation of their curriculum. Calls the
// routes with an in-memory database and a request from organisation A
// (sub-organisations 1, 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: false, permissions: [] };

function buildStore() {
  const curriculumA = { id: 50, sub_organizationId: 1, title: 'Own' };
  const curriculumB = { id: 60, sub_organizationId: 3, title: 'Other' };
  // provider 'other': the results route answers without asking any outside service
  const survey = (id, curriculum) => ({
    id, curriculumId: curriculum.id, title: `Survey ${id}`, provider: 'other',
    providerConfig: { formUrl: 'https://forms.example.test/x' }, isActive: true, displayOrder: 1, triggerCourseId: null,
  });
  return createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }, { id: 'org-b', title: 'B' }],
    sub_organizations: [{ id: 1, title: 'A1', organizationId: 'org-a' }, { id: 2, title: 'A2', organizationId: 'org-a' }, { id: 3, title: 'B1', organizationId: 'org-b' }],
    curriculums: [curriculumA, curriculumB],
    courses: [{ id: 10, sub_organizationId: 2, title: 'C' }, { id: 20, sub_organizationId: 3, title: 'Other course' }],
    curriculum_surveys: [survey(1, curriculumA), survey(2, curriculumB)],
  });
}

let store = buildStore();
useAsSharedClient(() => store);

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
const routes = {
  create: await load('curriculum-surveys/create.js'),
  update: await load('curriculum-surveys/update.js'),
  remove: await load('curriculum-surveys/delete.js'),
  fetch: await load('curriculum-surveys/fetch.js'),
  list: await load('curriculum-surveys/list.js'),
  results: await load('curriculum-surveys/results/fetch.js'),
};

const call = (route, method, args) => callRoute(routes[route], method, { orgContext: A, ...args });
const survey = (id) => store.tables.curriculum_surveys.find((s) => s.id === id);
const newSurvey = { title: 'New', provider: 'google_forms', providerConfig: { formUrl: 'https://forms.example.test/y' } };

test.beforeEach(() => {
  store = buildStore();
});

test('create: own curriculum and own trigger course only; author from the session', async () => {
  const own = await call('create', 'POST', { body: { ...newSurvey, curriculumId: '50', triggerCourseId: 10, createdBy: 'someone-else' } });
  assert.equal(own.statusCode, 201);
  assert.equal(own.body.survey.createdBy, 'user_a');
  assert.equal(own.body.survey.triggerCourseId, 10);

  const count = store.tables.curriculum_surveys.length;
  assert.equal((await call('create', 'POST', { body: { ...newSurvey, curriculumId: 60 } })).statusCode, 404);
  assert.equal((await call('create', 'POST', { body: { ...newSurvey, curriculumId: 50, triggerCourseId: 20 } })).statusCode, 404);
  assert.equal((await call('create', 'POST', { body: { ...newSurvey, curriculumId: '5O' } })).statusCode, 400);
  assert.equal((await call('create', 'POST', { body: { ...newSurvey, title: { a: 1 }, curriculumId: 50 } })).statusCode, 400);
  assert.equal(store.tables.curriculum_surveys.length, count, 'nothing created');
});

test('update: own survey only; trigger course own; author from the session', async () => {
  assert.equal((await call('update', 'PUT', { body: { id: 2, title: 'X' } })).statusCode, 404);
  assert.equal(survey(2).title, 'Survey 2', 'nothing changed');
  assert.equal((await call('update', 'PUT', { body: { id: 1, triggerCourseId: 20 } })).statusCode, 404);
  assert.equal(survey(1).triggerCourseId, null, 'nothing changed');

  const own = await call('update', 'PUT', { body: { id: '1', title: 'Changed', triggerCourseId: 10, updatedBy: 'someone-else' } });
  assert.equal(own.statusCode, 200);
  assert.equal(survey(1).title, 'Changed');
  assert.equal(survey(1).updatedBy, 'user_a');
});

test('delete, fetch, results: own survey only', async () => {
  assert.equal((await call('remove', 'DELETE', { body: { id: 2 } })).statusCode, 404);
  assert.equal(survey(2).isActive, true, 'not deleted');
  assert.equal((await call('fetch', 'GET', { query: { id: '2' } })).statusCode, 404);
  assert.equal((await call('results', 'GET', { query: { surveyId: '2' } })).statusCode, 404);
  assert.equal((await call('fetch', 'GET', { query: { id: '1x' } })).statusCode, 400);

  assert.equal((await call('fetch', 'GET', { query: { id: '1' } })).statusCode, 200);
  assert.equal((await call('results', 'GET', { query: { surveyId: '1' } })).statusCode, 200);
  assert.equal((await call('remove', 'DELETE', { body: { id: 1 } })).statusCode, 200);
  assert.equal(survey(1).isActive, false);
});

test('list: own curriculum only', async () => {
  const own = await call('list', 'GET', { query: { curriculumId: '50' } });
  assert.equal(own.statusCode, 200);
  assert.deepEqual(own.body.surveys.map((s) => s.id), [1]);
  assert.equal((await call('list', 'GET', { query: { curriculumId: '60' } })).statusCode, 404);
});
