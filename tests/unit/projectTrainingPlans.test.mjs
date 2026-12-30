// Run with: node --test tests/unit/projectTrainingPlans.test.mjs
// The training plans of a project: the organization's own project, and only plans of its own curriculums.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a' };
const B = { subOrganizationIds: [9], userId: 'user_b', organizationId: 'org-b' };

const store = createSchemaDb({
  projects: [{ id: 10, title: 'Project', sub_organizationId: 1 }, { id: 90, title: 'Other project', sub_organizationId: 9 }],
  curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }, { id: 42, title: 'Second', sub_organizationId: 2 }, { id: 49, title: 'Other curriculum', sub_organizationId: 9 }],
  // Project 10 is also linked to a curriculum of the other organization
  project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 10, curriculumId: 42 }, { id: 3, projectId: 10, curriculumId: 49 }, { id: 9, projectId: 90, curriculumId: 49 }],
  training_plans: [
    { id: 201, title: 'Of the curriculum', curriculumId: 41, status: 'active' },
    { id: 202, title: 'Of the second', curriculumId: 42, status: 'draft' },
    { id: 203, title: 'Of the project', curriculumId: 41, projectId: 10, status: 'draft' },
    { id: 204, title: 'Archived', curriculumId: 41, status: 'archived' },
    { id: 208, title: 'Other plan on the project', curriculumId: 49, projectId: 10, status: 'active' },
    { id: 209, title: 'Other plan', curriculumId: 49, status: 'active' }
  ],
  training_plan_days: [{ id: 1, trainingPlanId: 201, dayNumber: 1 }, { id: 9, trainingPlanId: 209, dayNumber: 1 }],
  training_plan_modules: [{ id: 1, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 1 }]
});
useAsSharedClient(() => store);
const route = (await import('../../src/pages/api/training-plans/fetch-for-project.js')).default;
const plansOf = (orgContext, projectId) => callRoute(route, 'GET', { query: { projectId }, orgContext });
const titles = (res) => res.body.trainingPlans.map((plan) => plan.title).sort();

test('an own project: the plans of its own curriculums, and its own', async () => {
  const res = await plansOf(A, '10');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(titles(res), ['Of the curriculum', 'Of the project', 'Of the second']);
  assert.equal(res.body.count, 3);
  const plan = res.body.trainingPlans.find((row) => row.id === 201);
  assert.deepEqual([plan.curriculumTitle, plan.source, plan.actualDays, plan.totalItems], ['Curriculum', 'curriculum', 1, 1]);
  assert.doesNotMatch(JSON.stringify(res.body), /Other/);
});

test('a project of another organization is not found, like one that does not exist', async () => {
  const other = await plansOf(A, '90');
  const missing = await plansOf(A, '12345');
  assert.deepEqual([other.statusCode, other.body], [404, missing.body]);
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(titles(await plansOf(B, '90')), ['Other plan']);
});

test('no organization, no plans; no project, a clear answer', async () => {
  assert.ok((await plansOf({ ...A, subOrganizationIds: [] }, '10')).statusCode >= 400);
  assert.equal((await plansOf(A, '')).statusCode, 400);
});
