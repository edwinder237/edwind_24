// Run with: node --test tests/unit/ownLearning.test.mjs
// Learning content is looked up through the caller's organisation.
// Organisation A has sub-organisations 1 and 2; organisation B has 3.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  subOrgIdsOf,
  readId,
  readIdList,
  requireCourse,
  requireModule,
  requireCurriculum,
  requireCurriculums,
  listCurriculumAssignments,
  saveCurriculumAssignments,
  trainingPlanWhere,
  trainingPlanInclude,
} from '../../src/lib/learning/ownLearning.js';

const A = [1, 2];
const B = [3];
const inIds = (clause, value) => clause.in.includes(value);

function makeDb() {
  const data = {
    courses: [{ id: 100, sub_organizationId: 1 }, { id: 300, sub_organizationId: 3 }],
    modules: [{ id: 110, courseId: 100 }, { id: 310, courseId: 300 }],
    curriculums: [
      { id: 501, title: 'A first', description: '', sub_organizationId: 1 },
      { id: 502, title: 'A second', description: '', sub_organizationId: 2 },
      { id: 503, title: 'B only', description: '', sub_organizationId: 3 },
    ],
    // Course 100 is linked to an own curriculum and, through an older link, to B's
    curriculum_courses: [
      { id: 1, courseId: 100, curriculumId: 501 },
      { id: 2, courseId: 100, curriculumId: 503 },
      { id: 3, courseId: 300, curriculumId: 503 },
    ],
  };
  const course = (id) => data.courses.find((c) => c.id === id);
  const curriculum = (id) => data.curriculums.find((c) => c.id === id);
  const db = {
    data,
    courses: { findFirst: async ({ where }) => data.courses.find((c) => c.id === where.id && inIds(where.sub_organizationId, c.sub_organizationId)) || null },
    modules: {
      findFirst: async ({ where }) =>
        data.modules.find((m) => m.id === where.id && inIds(where.course.sub_organizationId, course(m.courseId).sub_organizationId)) || null,
    },
    curriculums: {
      findFirst: async ({ where }) => data.curriculums.find((c) => c.id === where.id && inIds(where.sub_organizationId, c.sub_organizationId)) || null,
      findMany: async ({ where }) =>
        data.curriculums.filter((c) => (!where.id || where.id.in.includes(c.id)) && inIds(where.sub_organizationId, c.sub_organizationId)),
    },
    curriculum_courses: {
      findMany: async ({ where, include }) =>
        data.curriculum_courses
          .filter((l) => l.courseId === where.courseId && inIds(where.currculum.sub_organizationId, curriculum(l.curriculumId).sub_organizationId))
          .map((l) => ({ ...l, ...(include ? { currculum: curriculum(l.curriculumId) } : {}) })),
      deleteMany: async ({ where }) => {
        data.curriculum_courses = data.curriculum_courses.filter(
          (l) => !(l.courseId === where.courseId && inIds(where.currculum.sub_organizationId, curriculum(l.curriculumId).sub_organizationId))
        );
      },
      createMany: async ({ data: rows }) => {
        let next = 100;
        for (const row of rows) data.curriculum_courses.push({ id: next++, ...row });
      },
    },
  };
  db.$transaction = async (fn) => fn(db);
  return db;
}

test('the org context gives whole-number sub-organisations only', () => {
  assert.deepEqual(subOrgIdsOf({ subOrganizationIds: [1, '2', null, 3] }), [1, 3]);
  assert.deepEqual(subOrgIdsOf(null), []);
});

test('ids and id lists are read strictly', () => {
  assert.equal(readId('100', 'course'), 100);
  for (const bad of ['100 ', '1e2', 1.5, 0, -1, null, undefined, 'x', true]) {
    assert.throws(() => readId(bad, 'course'), /Invalid course/, String(bad));
  }
  assert.deepEqual(readIdList(['501', 502, 501], 'curriculum'), [501, 502]);
  assert.throws(() => readIdList('501', 'curriculum'), /Invalid curriculum list/);
  assert.throws(() => readIdList([501, 'x'], 'curriculum'), /Invalid curriculum/);
});

test('course, module and curriculum are found only in their own organisation', async () => {
  const db = makeDb();
  await requireCourse(db, A, 100);
  await assert.rejects(requireCourse(db, A, 300), /Course not found/);
  await assert.rejects(requireCourse(db, B, 100), /Course not found/);
  await assert.rejects(requireCourse(db, [], 100), /Course not found/);
  assert.deepEqual(await requireModule(db, A, 110), { id: 110, courseId: 100 });
  await assert.rejects(requireModule(db, A, 310), /Module not found/);
  await requireCurriculum(db, A, 502);
  await assert.rejects(requireCurriculum(db, A, 503), /Curriculum not found/);
  await requireCurriculums(db, A, [501, 502]);
  await assert.rejects(requireCurriculums(db, A, [501, 503]), /Curriculum not found/);
});

test("the picker lists only the organisation's curriculums and hides links to another's", async () => {
  const db = makeDb();
  const result = await listCurriculumAssignments(db, A, '100');
  assert.deepEqual(result.availableCurriculums.map((c) => c.id), [501, 502]);
  assert.deepEqual(result.courseCurriculums.map((l) => l.curriculumId), [501]);
  assert.ok(!JSON.stringify(result).includes('B only'), "another organisation's title is not returned");

  await assert.rejects(listCurriculumAssignments(db, A, '300'), /Course not found/);
  await assert.rejects(listCurriculumAssignments(db, A, undefined), /Invalid course/);
});

test('saving replaces only links to own curriculums and refuses foreign ids before changing anything', async () => {
  const db = makeDb();
  await saveCurriculumAssignments(db, A, 100, ['502']);
  const links = db.data.curriculum_courses.filter((l) => l.courseId === 100).map((l) => l.curriculumId).sort();
  assert.deepEqual(links, [502, 503], 'own link replaced, the older foreign link left as it is');

  const before = JSON.stringify(db.data.curriculum_courses);
  await assert.rejects(saveCurriculumAssignments(db, A, 100, [501, 503]), /Curriculum not found/);
  await assert.rejects(saveCurriculumAssignments(db, A, 300, [501]), /Course not found/);
  await assert.rejects(saveCurriculumAssignments(db, A, 100, 'all'), /Invalid curriculum list/);
  assert.equal(JSON.stringify(db.data.curriculum_courses), before, 'nothing changed by a refused save');

  await saveCurriculumAssignments(db, A, 100, []);
  assert.deepEqual(db.data.curriculum_courses.filter((l) => l.courseId === 100).map((l) => l.curriculumId), [503]);
});

// ---------- training plans ----------

const plans = [
  { id: 1, curriculumId: 501, projectId: 10, curriculumSub: 1, projectSub: 1 },
  { id: 2, curriculumId: 502, projectId: null, curriculumSub: 2, projectSub: null },
  { id: 3, curriculumId: 503, projectId: 30, curriculumSub: 3, projectSub: 3 },
  { id: 4, curriculumId: 501, projectId: 30, curriculumSub: 1, projectSub: 3 }, // own curriculum, other organisation's project
];
// Applies the where clause trainingPlanWhere builds
const pick = (where) =>
  plans
    .filter((p) => inIds(where.curriculum.sub_organizationId, p.curriculumSub))
    .filter((p) => where.OR.some((o) => (o.projectId === null ? p.projectId === null : p.projectId !== null && inIds(o.project.sub_organizationId, p.projectSub))))
    .filter((p) => where.id === undefined || p.id === where.id)
    .filter((p) => where.curriculumId === undefined || p.curriculumId === where.curriculumId)
    .filter((p) => where.projectId === undefined || p.projectId === where.projectId)
    .map((p) => p.id);

test('training plans: with no parameter, only the organisation\'s own', () => {
  assert.deepEqual(pick(trainingPlanWhere(A, {})), [1, 2]);
  assert.deepEqual(pick(trainingPlanWhere(B, {})), [3]);
});

test('training plans: by id, by curriculum and by project, never another organisation\'s', () => {
  assert.deepEqual(pick(trainingPlanWhere(A, { id: '1' })), [1]);
  assert.deepEqual(pick(trainingPlanWhere(A, { id: '3' })), []);
  assert.deepEqual(pick(trainingPlanWhere(A, { curriculumId: '501' })), [1]);
  assert.deepEqual(pick(trainingPlanWhere(A, { curriculumId: '501', projectId: '30' })), [], 'a plan whose project is another organisation\'s');
  assert.deepEqual(pick(trainingPlanWhere(B, { curriculumId: '501' })), []);
  assert.throws(() => trainingPlanWhere(A, { id: '1; x' }), /Invalid training plan/);
  assert.throws(() => trainingPlanWhere(A, { curriculumId: '501', projectId: 'x' }), /Invalid project/);
  assert.throws(() => trainingPlanWhere([], {}), /not found/);
});

test('training plans: nested content limited to the organisation, project to id and title', () => {
  const include = trainingPlanInclude(A);
  assert.deepEqual(include.project, { select: { id: true, title: true } });
  assert.deepEqual(include.curriculum.include.curriculum_courses.where, { course: { sub_organizationId: { in: A } } });
  const moduleWhere = JSON.stringify(include.days.include.modules.where);
  for (const part of ['"module":{"course":{"sub_organizationId":{"in":[1,2]}}}', '"course":{"sub_organizationId":{"in":[1,2]}}', '"supportActivity":{"curriculum":{"sub_organizationId":{"in":[1,2]}}}']) {
    assert.ok(moduleWhere.includes(part), part);
  }
});

test('both routes use these rules', async () => {
  const assignments = await readFile(new URL('../../src/pages/api/courses/curriculum-assignments.js', import.meta.url), 'utf8');
  assert.match(assignments, /listCurriculumAssignments\(prisma, subOrgIdsOf\(req\.orgContext\), req\.query\.courseId\)/);
  assert.match(assignments, /saveCurriculumAssignments\(prisma, subOrgIdsOf\(req\.orgContext\), courseId, curriculumIds\)/);
  assert.doesNotMatch(assignments, /prisma\.curriculums\.findMany|parseInt\(/);

  const fetchPlans = await readFile(new URL('../../src/pages/api/training-plans/fetch.js', import.meta.url), 'utf8');
  assert.match(fetchPlans, /where: trainingPlanWhere\(subOrganizationIds, \{ id, curriculumId, projectId \}\)/);
  assert.match(fetchPlans, /include: trainingPlanInclude\(subOrganizationIds\)/);
  assert.doesNotMatch(fetchPlans, /project: true|parseInt\(/);
});
