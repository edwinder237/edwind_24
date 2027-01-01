// Run with: node --test tests/unit/ownLearning.test.mjs
// Learning content that a request names is looked up through req.db: another organisation's is not found.
// Organisation A has sub-organisations 1 and 2; organisation B has 3.
// That each route looks it up before it changes anything, otherOrganization.test.mjs asks the routes themselves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const own = await import('../../src/lib/learning/ownLearning.js');
const { leadsToOwn, withoutOlderLinks } = await import('../../src/lib/prisma/olderLinks.js');

const by = { createdBy: 'user' };
const ROWS = () => ({
  courses: [{ id: 100, title: 'A course', sub_organizationId: 1 }, { id: 300, title: 'B course', sub_organizationId: 3 }],
  modules: [{ id: 110, courseId: 100 }, { id: 310, courseId: 300 }],
  activities: [{ id: 120, moduleId: 110 }, { id: 320, moduleId: 310 }],
  curriculums: [
    { id: 501, title: 'A first', sub_organizationId: 1 },
    { id: 502, title: 'A second', sub_organizationId: 2 },
    { id: 503, title: 'B only', sub_organizationId: 3 }
  ],
  // Course 100 is linked to an own curriculum and, through an older link, to B's
  curriculum_courses: [
    { id: 1, courseId: 100, curriculumId: 501 },
    { id: 2, courseId: 100, curriculumId: 503 },
    { id: 3, courseId: 300, curriculumId: 503 }
  ],
  supportActivities: [{ id: 150, title: 'A activity', curriculumId: 502 }, { id: 350, title: 'B activity', curriculumId: 503 }],
  projects: [{ id: 10, title: 'A project', sub_organizationId: 1 }, { id: 30, title: 'B project', sub_organizationId: 3 }],
  training_plans: [
    { id: 1, title: 'P1', curriculumId: 501, projectId: 10, ...by },
    { id: 2, title: 'P2', curriculumId: 502, projectId: null, ...by },
    { id: 3, title: 'P3', curriculumId: 503, projectId: 30, ...by },
    { id: 4, title: 'P4', curriculumId: 501, projectId: 30, ...by } // own curriculum, other organisation's project
  ],
  training_plan_days: [{ id: 21, trainingPlanId: 1, dayNumber: 1 }],
  training_plan_modules: [
    { id: 31, trainingPlanDayId: 21, moduleOrder: 1, moduleId: 110 },
    { id: 32, trainingPlanDayId: 21, moduleOrder: 2, moduleId: 310 },
    { id: 33, trainingPlanDayId: 21, moduleOrder: 3, courseId: 300 },
    { id: 34, trainingPlanDayId: 21, moduleOrder: 4, courseId: 100 },
    { id: 35, trainingPlanDayId: 21, moduleOrder: 5, supportActivityId: 350 },
    { id: 36, trainingPlanDayId: 21, moduleOrder: 6, customTitle: 'Lunch' }
  ]
});
const dbOf = (subOrganizationIds) => createScopedDb({ userId: 'user', subOrganizationIds });
const A = dbOf([1, 2]);
const B = dbOf([3]);
test.beforeEach(() => { store = createSchemaDb(ROWS()); });

test('the org context gives whole-number sub-organisations only', () => {
  assert.deepEqual(own.subOrgIdsOf({ subOrganizationIds: [1, '2', null, 3] }), [1, 3]);
  assert.deepEqual(own.subOrgIdsOf(null), []);
});

test('ids and id lists are read strictly', () => {
  assert.equal(own.readId('100', 'course'), 100);
  for (const bad of ['100 ', '1e2', 1.5, 0, -1, null, undefined, 'x', true]) {
    assert.throws(() => own.readId(bad, 'course'), /Invalid course/, String(bad));
  }
  assert.deepEqual(own.readIdList(['501', 502, 501], 'curriculum'), [501, 502]);
  assert.throws(() => own.readIdList('501', 'curriculum'), /Invalid curriculum list/);
  assert.throws(() => own.readIdList([501, 'x'], 'curriculum'), /Invalid curriculum/);
});

test('each is found only in its own organisation', async () => {
  const GUARDS = [
    ['requireCourse', 100, 300, 'Course'], ['requireModule', 110, 310, 'Module'], ['requireCurriculum', 502, 503, 'Curriculum'],
    ['requireActivity', 120, 320, 'Activity'], ['requireProject', 10, 30, 'Project'], ['requireTrainingPlan', 1, 3, 'Training plan']
  ];
  for (const [guard, mine, theirs, label] of GUARDS) {
    const notFound = { statusCode: 404, message: `${label} not found` };
    assert.equal((await own[guard](A, mine)).id, mine, guard);
    assert.equal((await own[guard](B, theirs)).id, theirs, guard);
    for (const [db, id] of [[A, theirs], [B, mine], [A, 999], [dbOf([]), mine]]) await assert.rejects(own[guard](db, id), notFound, `${guard} ${id}`);
  }
  await own.requireCurriculums(A, [501, 502]);
  await assert.rejects(own.requireCurriculums(A, [501, 503]), /Curriculum not found/);
  await own.requireTrainingPlan(A, 2); // without a project
  await assert.rejects(own.requireTrainingPlan(A, 4), /Training plan not found/, "own curriculum, other organisation's project");
});

test("the picker lists only the organisation's curriculums and hides links to another's", async () => {
  const result = await own.listCurriculumAssignments(A, '100');
  assert.deepEqual(result.availableCurriculums.map((c) => c.id), [501, 502]);
  assert.deepEqual(result.courseCurriculums.map((l) => l.curriculumId), [501]);
  assert.ok(!JSON.stringify(result).includes('B only'), "another organisation's title is not returned");

  await assert.rejects(own.listCurriculumAssignments(A, '300'), /Course not found/);
  await assert.rejects(own.listCurriculumAssignments(A, undefined), /Invalid course/);
});

test('saving replaces only links to own curriculums and refuses foreign ids before changing anything', async () => {
  const linked = () => store.tables.curriculum_courses.filter((l) => l.courseId === 100).map((l) => l.curriculumId).sort();
  await own.saveCurriculumAssignments(A, 100, ['502']);
  assert.deepEqual(linked(), [502, 503], 'own link replaced, the older foreign link left as it is');

  const before = JSON.stringify(store.tables.curriculum_courses);
  await assert.rejects(own.saveCurriculumAssignments(A, 100, [501, 503]), /Curriculum not found/);
  await assert.rejects(own.saveCurriculumAssignments(A, 300, [501]), /Course not found/);
  await assert.rejects(own.saveCurriculumAssignments(A, 100, 'all'), /Invalid curriculum list/);
  assert.equal(JSON.stringify(store.tables.curriculum_courses), before, 'nothing changed by a refused save');

  await own.saveCurriculumAssignments(A, 100, []);
  assert.deepEqual(linked(), [503]);
});

test('training plans: by number, by curriculum and by project', () => {
  assert.deepEqual(own.trainingPlanWhere({}), {});
  assert.deepEqual(own.trainingPlanWhere({ id: 1, curriculumId: 501 }), { id: 1 });
  assert.deepEqual(own.trainingPlanWhere({ curriculumId: 501 }), { curriculumId: 501 });
  assert.deepEqual(own.trainingPlanWhere({ curriculumId: 501, projectId: 10 }), { curriculumId: 501, projectId: 10 });
  assert.deepEqual(own.trainingPlanWhere({ projectId: 10 }), {}, 'a project alone chooses nothing');
});

test('training plans: an older link to another organisation takes the plan, or the part of its day, out of the answer', async () => {
  const plans = (await A.training_plans.findMany({ include: own.TRAINING_PLAN_INCLUDE })).filter(own.isOwnPlan).map(own.withOwnParts);
  assert.deepEqual(plans.map(({ id }) => id), [1, 2]);
  assert.deepEqual(plans[0].days[0].modules.map(({ id }) => id), [31, 34, 36]);
  assert.deepEqual(plans[0].project, { id: 10, title: 'A project' });
  assert.deepEqual(plans[0].curriculum.curriculum_courses.map(({ courseId }) => courseId), [100]);
  assert.ok(!JSON.stringify(plans).includes('B '));
  assert.deepEqual(own.TRAINING_PLAN_RESULT_INCLUDE.project, { select: { id: true, title: true } });
});

test("a plan's modules, courses and activities must be the organisation's own", async () => {
  const days = [{ modules: [{ moduleId: 110 }, { courseId: 100 }, { supportActivityId: 150 }, { moduleId: null }] }, {}];
  await own.verifyPlanReferences(A, days);
  for (const [field, id, label] of [['moduleId', 310, 'Module'], ['courseId', 300, 'Course'], ['supportActivityId', 350, 'Support activity']]) {
    const mixed = [{ modules: [{ moduleId: 110 }, { [field]: id }] }];
    await assert.rejects(own.verifyPlanReferences(A, mixed), new RegExp(`${label} not found`));
  }
  await assert.rejects(own.verifyPlanReferences(B, days), /not found/);
  await assert.rejects(own.verifyPlanReferences(dbOf([]), days), /not found/);
});

test('an older link is seen by its empty record with a number, and the number goes', () => {
  const session = { id: 1, courseId: 300, course: null, roomId: null, room: null, supportActivityId: 150, supportActivity: { id: 150 } };
  assert.equal(leadsToOwn(session, ['course']), false);
  assert.equal(leadsToOwn(session, ['room', 'supportActivity']), true);
  assert.deepEqual(withoutOlderLinks(session, ['course', 'room', 'supportActivity']), { ...session, courseId: null });
  assert.deepEqual(withoutOlderLinks({ id: 1, training_recipient: null, trainingRecipientId: 7 }, ['training_recipient']).trainingRecipientId, null);
  assert.throws(() => leadsToOwn({ id: 1, courseId: 300 }, ['course']), /Ask for "course"/);
});
