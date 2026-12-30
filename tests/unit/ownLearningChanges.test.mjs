// Run with: node --test tests/unit/ownLearningChanges.test.mjs
// Routes that change, delete or show learning content look records up through
// the caller's organisation first. Organisation A: sub-organisations 1, 2; B: 3.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  MODULE_UPDATE_FIELDS,
  pickModuleUpdate,
  readPlanDays,
  verifyPlanReferences,
  planDaysCreate,
  requireTrainingPlan,
  requireProject,
  TRAINING_PLAN_RESULT_INCLUDE,
} from '../../src/lib/learning/ownLearning.js';

const A = [1, 2];
const B = [3];
const inIds = (clause, value) => clause.in.includes(value);

const data = {
  courses: [{ id: 100, sub: 1 }, { id: 300, sub: 3 }],
  modules: [{ id: 110, courseId: 100 }, { id: 310, courseId: 300 }],
  supportActivities: [{ id: 150, curriculumSub: 2 }, { id: 350, curriculumSub: 3 }],
  projects: [{ id: 10, sub: 1 }, { id: 30, sub: 3 }],
  training_plans: [
    { id: 1, curriculumSub: 1, projectId: 10, projectSub: 1 },
    { id: 2, curriculumSub: 3, projectId: 30, projectSub: 3 },
    { id: 3, curriculumSub: 1, projectId: 30, projectSub: 3 },
    { id: 4, curriculumSub: 2, projectId: null, projectSub: null },
  ],
};
const sub = (courseId) => data.courses.find((c) => c.id === courseId).sub;
const db = {
  modules: { findMany: async ({ where }) => data.modules.filter((m) => where.id.in.includes(m.id) && inIds(where.course.sub_organizationId, sub(m.courseId))) },
  courses: { findMany: async ({ where }) => data.courses.filter((c) => where.id.in.includes(c.id) && inIds(where.sub_organizationId, c.sub)) },
  supportActivities: {
    findMany: async ({ where }) => data.supportActivities.filter((a) => where.id.in.includes(a.id) && inIds(where.curriculum.sub_organizationId, a.curriculumSub)),
  },
  projects: { findFirst: async ({ where }) => data.projects.find((p) => p.id === where.id && inIds(where.sub_organizationId, p.sub)) || null },
  training_plans: {
    findFirst: async ({ where }) =>
      data.training_plans.find(
        (p) =>
          p.id === where.id &&
          inIds(where.curriculum.sub_organizationId, p.curriculumSub) &&
          where.OR.some((o) => (o.projectId === null ? p.projectId === null : p.projectId !== null && inIds(o.project.sub_organizationId, p.projectSub)))
      ) || null,
  },
};

test('a module update keeps only allowed fields: never its id, course or dates', () => {
  const picked = pickModuleUpdate({
    title: 'T', summary: 'S', JSONContent: { a: 1 }, moduleOrder: 2, published: true,
    id: 999, courseId: 300, course: { connect: { id: 300 } }, createdAt: 'x', lastUpdated: 'y',
    activities: [], module_objectives: [], isEditing: true, sub_organizationId: 3, unknown: 1,
  });
  assert.deepEqual(picked, { title: 'T', summary: 'S', JSONContent: { a: 1 }, moduleOrder: 2, published: true });
  for (const field of ['id', 'courseId', 'course', 'createdAt', 'lastUpdated']) {
    assert.ok(!MODULE_UPDATE_FIELDS.includes(field), field);
  }
  assert.deepEqual(pickModuleUpdate(null), {});
  assert.deepEqual(pickModuleUpdate([1, 2]), {});
});

test('plan days are read strictly', () => {
  const days = readPlanDays([{ dayTitle: 'D1', modules: [{ moduleId: '110', courseId: 0, supportActivityId: null, title: 'x' }] }]);
  assert.deepEqual(days[0].modules[0].moduleId, 110);
  assert.equal(days[0].modules[0].courseId, null);
  assert.deepEqual(readPlanDays(undefined), []);
  for (const bad of ['x', [null], [{ modules: 'x' }], [{ modules: [{ moduleId: 'x' }] }], [{ modules: [{ courseId: '1e2' }] }]]) {
    assert.throws(() => readPlanDays(bad), /Invalid/, JSON.stringify(bad));
  }
  const create = planDaysCreate(days);
  assert.equal(create[0].dayNumber, 1);
  assert.equal(create[0].modules.create[0].moduleOrder, 1);
});

test("a plan's modules, courses and activities must be the organisation's own", async () => {
  const own = readPlanDays([{ modules: [{ moduleId: 110 }, { courseId: 100 }, { supportActivityId: 150 }] }]);
  await verifyPlanReferences(db, A, own);
  for (const [field, id, label] of [['moduleId', 310, 'Module'], ['courseId', 300, 'Course'], ['supportActivityId', 350, 'Support activity']]) {
    const mixed = readPlanDays([{ modules: [{ moduleId: 110 }, { [field]: id }] }]);
    await assert.rejects(verifyPlanReferences(db, A, mixed), new RegExp(`${label} not found`));
  }
  await assert.rejects(verifyPlanReferences(db, B, own), /not found/);
  await assert.rejects(verifyPlanReferences(db, [], own), /not found/);
});

test('a project and a training plan are found only in their own organisation', async () => {
  await requireProject(db, A, 10);
  await assert.rejects(requireProject(db, A, 30), /Project not found/);
  await requireTrainingPlan(db, A, 1);
  await requireTrainingPlan(db, A, 4);
  await assert.rejects(requireTrainingPlan(db, A, 2), /Training plan not found/);
  await assert.rejects(requireTrainingPlan(db, A, 3), /Training plan not found/, "own curriculum, other organisation's project");
  await assert.rejects(requireTrainingPlan(db, B, 1), /Training plan not found/);
  assert.deepEqual(TRAINING_PLAN_RESULT_INCLUDE.project, { select: { id: true, title: true } });
});

// ---------- every route checks before it changes anything ----------

const read = (path) => readFile(new URL(`../../src/pages/api/${path}`, import.meta.url), 'utf8');
const WRITE = /prisma\.\w+\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(|prisma\.\$transaction\(/;

const ROUTES = {
  'courses/instructors.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/db-update-module.js': 'await requireModule(prisma, subOrgIdsOf(req.orgContext), parsedModuleId);',
  'courses/updateCourse.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/deleteCourse.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/activateCourse.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/deactivateCourse.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/duplicate.js': 'await requireCourse(prisma, subOrgIdsOf(req.orgContext), courseId);',
  'courses/db-delete-module.js': 'await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);',
  'courses/duplicate-module.js': 'await requireModule(prisma, subOrgIdsOf(req.orgContext), moduleId);',
  'training-plans/create.js': 'await verifyPlanReferences(prisma, subOrganizationIds, days);',
  'training-plans/update.js': 'await verifyPlanReferences(prisma, subOrganizationIds, days);',
  'training-plans/delete.js': 'await requireTrainingPlan(prisma, subOrgIdsOf(req.orgContext), id);',
};

test('each route checks the organisation before its first change, and reads ids strictly', async () => {
  for (const [path, check] of Object.entries(ROUTES)) {
    const src = await read(path);
    const checkAt = src.indexOf(check);
    assert.ok(checkAt !== -1, `${path} has its check`);
    const write = WRITE.exec(src);
    assert.ok(!write || write.index > checkAt, `${path} checks before it changes anything`);
    assert.doesNotMatch(src, /parseInt\((id|courseId|moduleId|instructorId|curriculumId|projectId)\)/, `${path} reads ids strictly`);
  }
});

test('specific rules: module fields by allow list, plan update in one transaction, own instructors only', async () => {
  const moduleUpdate = await read('courses/db-update-module.js');
  assert.match(moduleUpdate, /const updateData = pickModuleUpdate\(editedModule\);/);
  assert.doesNotMatch(moduleUpdate, /\{ \.\.\.editedModule \}/);

  const planUpdate = await read('training-plans/update.js');
  assert.match(planUpdate, /await requireTrainingPlan\(prisma, subOrganizationIds, id\);/);
  const txAt = planUpdate.indexOf('prisma.$transaction(');
  assert.ok(txAt > planUpdate.indexOf('verifyPlanReferences('), 'checked before the transaction');
  assert.ok(planUpdate.indexOf('tx.training_plan_days.deleteMany') > txAt, 'days replaced inside the transaction');

  const planCreate = await read('training-plans/create.js');
  assert.match(planCreate, /await requireCurriculum\(prisma, subOrganizationIds, curriculumId\);/);
  assert.match(planCreate, /if \(projectId\) await requireProject\(prisma, subOrganizationIds, projectId\);/);

  const instructors = await read('courses/instructors.js');
  assert.match(instructors, /await verifyInstructor\(prisma, subOrgIdsOf\(req\.orgContext\), instructorId\);/);
  assert.match(instructors, /instructor: \{ sub_organizationId: \{ in: subOrgIdsOf\(req\.orgContext\) \} \}/);
  assert.equal((instructors.match(/const courseId = await ownCourseId\(req\);/g) || []).length, 4, 'all four methods check the course');
});
