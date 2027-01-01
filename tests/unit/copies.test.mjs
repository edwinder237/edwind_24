// Run with: node --test tests/unit/copies.test.mjs
// A copy of a course, a module or a curriculum has everything the original has, except what is named here.
// Each original has a value in every field, so a field that the database gets later is asked for by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, fillRow, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';

let store;
useAsSharedClient(() => store);
test.beforeEach(() => {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }],
    sub_organizations: [{ id: 1, title: 'A1', organizationId: 'org-a' }],
    user: [{ id: 'u-1', workos_user_id: 'user_a', email: 'a@example.test', name: 'A' }],
    courses: [fillRow('courses', { id: 10, title: 'Course', sub_organizationId: 1, createdBy: 'user_b', isActive: false }), { id: 11, title: 'Other', sub_organizationId: 1, createdBy: 'user_b' }],
    modules: [
      fillRow('modules', { id: 20, title: 'First', courseId: 10, moduleOrder: 1, published: false }),
      fillRow('modules', { id: 21, title: 'Empty', courseId: 10, moduleOrder: 2, published: true })
    ],
    activities: [
      fillRow('activities', { id: 30, title: 'Draft', moduleId: 20, ActivityOrder: 1, published: false }),
      fillRow('activities', { id: 31, title: 'Ready', moduleId: 20, ActivityOrder: 2, published: true })
    ],
    course_checklist_items: [fillRow('course_checklist_items', { id: 40, title: 'Item', courseId: 10, moduleId: 20 })],
    curriculums: [fillRow('curriculums', { id: 50, title: 'Curriculum', sub_organizationId: 1, status: 'archived', isDefault: true }), { id: 51, title: 'Bare', sub_organizationId: 1 }],
    curriculum_courses: [{ id: 60, curriculumId: 50, courseId: 10 }, { id: 61, curriculumId: 50, courseId: 11 }],
    supportActivities: [
      fillRow('supportActivities', { id: 70, title: 'Lunch', curriculumId: 50, activityType: 'Break', isActive: false }),
      fillRow('supportActivities', { id: 71, title: 'Visit', curriculumId: 50, activityType: 'Visit', isActive: true })
    ]
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a' };
const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const [copyModule, copyCourse, copyCurriculum, createProject] = await Promise.all(['courses/duplicate-module', 'courses/duplicate', 'curriculums/duplicate', 'projects/db-create-project'].map(load));
const ask = (route, body) => callRoute(route, 'POST', { orgContext, body });
const rows = (model, where = {}) => store.db[model].findMany({ where, orderBy: { id: 'asc' } });
const last = async (model) => (await rows(model)).at(-1);
const counts = () => Object.fromEntries(Object.entries(store.tables).map(([name, all]) => [name, all.length]));

const OWN = ['id', 'cuid', 'createdAt', 'updatedAt', 'lastUpdated'];
/** The fields in which the copy differs from the original, and what the copy has there. The record's own are left out. */
const differences = (original, copy) => Object.fromEntries(Object.keys(original)
  .filter((name) => !OWN.includes(name) && JSON.stringify(copy[name] ?? null) !== JSON.stringify(original[name] ?? null))
  .map((name) => [name, copy[name] ?? null]));

test('a copied module has everything, and so do its activities', async () => {
  const [original] = await rows('modules', { id: 20 });
  const res = await ask(copyModule, { moduleId: 20 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const copy = await last('modules');
  assert.deepEqual(differences(original, copy), { title: 'First (Copy)', moduleOrder: 3 });
  const [before, now] = [await rows('activities', { moduleId: 20 }), await rows('activities', { moduleId: copy.id })];
  assert.equal(now.length, 2);
  before.forEach((activity, i) => assert.deepEqual(differences(activity, now[i]), { moduleId: copy.id }, 'what wasn\'t published still isn\'t, and the link is there'));
  assert.deepEqual([res.body.success, res.body.module.id, res.body.module.activities.map((one) => one.title)], [true, copy.id, ['Draft', 'Ready']]);
});

test('a module without activities is copied too', async () => {
  const res = await ask(copyModule, { moduleId: 21 });
  assert.deepEqual([res.statusCode, res.body.module.title, res.body.module.activities], [200, 'Empty (Copy)', []]);
});

test('a copied course has everything, as a draft', async () => {
  const [original] = await rows('courses', { id: 10 });
  const res = await ask(copyCourse, { id: 10 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const copy = await last('courses');
  assert.deepEqual(differences(original, copy), {
    title: 'Course (Copy)', published: false, currentVersionId: null, draftVersionId: null, isActive: true, deletedBy: null
  }, 'and in use, also when the original was put away');

  const [modules, copies] = [await rows('modules', { courseId: 10 }), await rows('modules', { courseId: copy.id })];
  assert.equal(copies.length, 2);
  modules.forEach((module, i) => assert.deepEqual(differences(module, copies[i]), { duration: null, customDuration: null, courseId: copy.id }, 'its length is counted from its activities'));
  const [before, now] = [await rows('activities', { moduleId: 20 }), await rows('activities', { moduleId: copies[0].id })];
  assert.equal(now.length, 2);
  before.forEach((activity, i) => assert.deepEqual(differences(activity, now[i]), { moduleId: copies[0].id }));

  const [[item], [itemCopy]] = [await rows('course_checklist_items', { courseId: 10 }), await rows('course_checklist_items', { courseId: copy.id })];
  assert.deepEqual(differences(item, itemCopy), { courseId: copy.id, moduleId: copies[0].id, updatedBy: null });
});

const CURRICULUM = { status: 'active', isDefault: false };
async function isCopyOfCurriculum(copy, changed) {
  const [original] = await rows('curriculums', { id: 50 });
  assert.deepEqual(differences(original, copy), { ...CURRICULUM, ...changed });
  assert.deepEqual((await rows('curriculum_courses', { curriculumId: copy.id })).map((one) => one.courseId), [10, 11]);
  const [before, now] = [await rows('supportActivities', { curriculumId: 50 }), await rows('supportActivities', { curriculumId: copy.id })];
  assert.equal(now.length, 2);
  before.forEach((activity, i) => assert.deepEqual(differences(activity, now[i]), { curriculumId: copy.id, createdBy: 'user_a', updatedBy: null }, 'a break is still a break'));
}

test('a copied curriculum has its courses and its support activities, each of its own kind', async () => {
  const res = await ask(copyCurriculum, { id: 50 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  await isCopyOfCurriculum(await last('curriculums'), { title: 'Curriculum (Copy)' });
});

test('and so has the one that a new project gets from a default curriculum', async () => {
  const res = await ask(createProject, { newProject: { title: 'New', cuid: 'new', curriculumId: 50, isDefaultCurriculum: true } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  await isCopyOfCurriculum(await last('curriculums'), { title: 'New - Curriculum' });
  assert.equal((await last('project_curriculums')).curriculumId, (await last('curriculums')).id);
});

test('a curriculum with nothing in it is copied too', async () => {
  const res = await ask(copyCurriculum, { id: 51 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const copy = await last('curriculums');
  assert.deepEqual([copy.title, (await rows('curriculum_courses', { curriculumId: copy.id })).length, (await rows('supportActivities', { curriculumId: copy.id })).length], ['Bare (Copy)', 0, 0]);
});

test('a copy that can\'t be finished leaves nothing behind', async () => {
  // A module and its activities are two writes: the second one fails
  let before = counts();
  const { createMany } = store.db.activities;
  store.db.activities.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(ask(copyModule, { moduleId: 20 }), /stopped/);
  store.db.activities.createMany = createMany;
  assert.deepEqual(counts(), before);

  const steps = stepsOfTransactions(store.db);
  await ask(copyCurriculum, { id: 50 });
  assert.deepEqual(steps.map((all) => all.map(([what]) => what).filter((what) => /create/.test(what))), [['curriculums.create', 'curriculum_courses.createMany', 'supportActivities.createMany']], 'all in one transaction');
  before = counts();
  store.db.supportActivities.createMany = async () => { throw new Error('stopped'); };
  await assert.rejects(ask(copyCurriculum, { id: 50 }), /stopped/);
  assert.deepEqual(counts(), before);
});
