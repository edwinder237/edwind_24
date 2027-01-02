// Run with: node --test tests/unit/orgGuards.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
useAsSharedClient(() => store);
const guards = await import('../../src/lib/api/orgGuards.js');
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');

// Two made-up organizations. A has sub-organizations 1 and 2, B has 7.
const ORG_A = { orgContext: { organizationId: 'org-a', subOrganizationIds: [1, 2] } };
const ORG_B = { orgContext: { organizationId: 'org-b', subOrganizationIds: [7] } };

const DATA = {
  projects: [
    { id: 10, title: 'A one', sub_organizationId: 1 },
    { id: 11, title: 'A two', sub_organizationId: 2 },
    { id: 70, title: 'B one', sub_organizationId: 7 }
  ],
  events: [
    { id: 100, projectId: 10 },
    { id: 110, projectId: 11 },
    { id: 700, projectId: 70 }
  ],
  groups: [
    { id: 200, projectId: 10 },
    { id: 270, projectId: 70 }
  ],
  project_participants: [
    { id: 300, projectId: 10 },
    { id: 311, projectId: 11 },
    { id: 370, projectId: 70 }
  ],
  courses: [
    { id: 401, title: 'A second course', sub_organizationId: 1 },
    { id: 400, sub_organizationId: 2 },
    { id: 470, sub_organizationId: 7 }
  ],
  modules: [
    { id: 801, title: 'Module of A second course', courseId: 401 },
    { id: 800, courseId: 400 },
    { id: 870, courseId: 470 }
  ],
  course_assessments: [
    { id: 500, courseId: 400 },
    { id: 570, courseId: 470 }
  ],
  // 600: A's enrolment, A's course. 670: B's enrolment, B's course.
  // 601: A's enrolment scored on an assessment of B's course. 671: the reverse.
  participant_assessment_scores: [
    { id: 600, participantId: 300, courseAssessmentId: 500 },
    { id: 670, participantId: 370, courseAssessmentId: 570 },
    { id: 601, participantId: 311, courseAssessmentId: 570 },
    { id: 671, participantId: 370, courseAssessmentId: 500 }
  ]
};

/** A request as createHandler hands it on: with a req.db of its own organization, on the same made-up database */
const store = createSchemaDb(DATA);
const from = (context) => ({ ...context, db: createScopedDb(context.orgContext, store.db) });
const A = from(ORG_A);
const B = from(ORG_B);

const notFound = (what) => (error) => error.statusCode === 404 && error.message === `${what} not found`;
const badRequest = (error) => error.statusCode === 400;

test('a project of the caller\'s organization is returned, in any of its sub-organizations', async () => {
  const { requireProject } = guards;
  assert.equal((await requireProject(A, 10)).title, 'A one');
  assert.equal((await requireProject(A, '11')).title, 'A two');
  assert.equal((await requireProject(B, 70)).title, 'B one');
});

test('another organization\'s project is not found, exactly like one that does not exist', async () => {
  const { requireProject } = guards;
  await assert.rejects(requireProject(A, 70), notFound('Project'));
  await assert.rejects(requireProject(B, 10), notFound('Project'));
  await assert.rejects(requireProject(A, 999), notFound('Project'));

  // The two refusals are indistinguishable.
  const foreign = await requireProject(A, 70).catch((error) => error);
  const missing = await requireProject(A, 999).catch((error) => error);
  assert.deepEqual([foreign.statusCode, foreign.message, foreign.code], [missing.statusCode, missing.message, missing.code]);
});

test('events, groups and enrolments are found only through a project of the caller', async () => {
  assert.equal((await guards.requireEvent(A, 100)).id, 100);
  assert.equal((await guards.requireGroup(A, 200)).id, 200);
  assert.equal((await guards.requireEnrollee(A, 300)).id, 300);

  await assert.rejects(guards.requireEvent(A, 700), notFound('Event'));
  await assert.rejects(guards.requireGroup(A, 270), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(A, 370), notFound('Participant'));

  await assert.rejects(guards.requireEvent(B, 100), notFound('Event'));
  await assert.rejects(guards.requireGroup(B, 200), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(B, 300), notFound('Participant'));
});

test('with a project named, the child must be in that very project', async () => {
  assert.equal((await guards.requireEnrollee(A, 300, { projectId: 10 })).id, 300);
  assert.equal((await guards.requireEvent(A, 100, { projectId: '10' })).id, 100);
  assert.equal((await guards.requireGroup(A, 200, { projectId: 10 })).id, 200);

  // The caller's own records, but of their other project: not this project's.
  await assert.rejects(guards.requireEnrollee(A, 311, { projectId: 10 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(A, 110, { projectId: 10 }), notFound('Event'));
  await assert.rejects(guards.requireGroup(A, 200, { projectId: 11 }), notFound('Group'));

  // Naming another organization's project does not open its children.
  await assert.rejects(guards.requireEnrollee(A, 370, { projectId: 70 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(A, 700, { projectId: 70 }), notFound('Event'));
});

test('the organization always comes from the caller\'s context, never from what the route passes', async () => {
  // A route cannot widen the lookup through the options: only select and include are passed on.
  const widened = { where: { id: 70 }, sub_organizationId: 7, subOrganizationIds: [7] };
  await assert.rejects(guards.requireProject(A, 70, widened), notFound('Project'));
  await assert.rejects(guards.requireAssessment(A, 570, widened), notFound('Assessment'));
  await assert.rejects(guards.requireScore(A, 670, widened), (error) => error.statusCode === 404);
  assert.deepEqual(await guards.requireProject(A, 10, { ...widened, select: { id: true } }), { id: 10 });
  const { groups } = await guards.requireProject(A, 10, { include: { groups: true } });
  assert.deepEqual(groups.map(({ id }) => id), [200]);
});

test('without a usable organization context, or with something that is not an id, nothing is looked up', async () => {
  store.read.clear();
  const unusable = [null, {}, { subOrganizationIds: '1,2' }, { subOrganizationIds: [1, '2'] }].map((orgContext) => from({ orgContext }));
  for (const req of [undefined, null, {}, { orgContext: ORG_A.orgContext }, ...unusable]) {
    await assert.rejects(guards.requireProject(req, 10), badRequest);
    await assert.rejects(guards.requireEvent(req, 100), badRequest);
    await assert.rejects(guards.requireGroup(req, 200), badRequest);
    await assert.rejects(guards.requireEnrollee(req, 300), badRequest);
  }

  for (const id of [undefined, null, '', 0, -10, '10abc', '10 OR 1=1', 1.5, [10], { id: 10 }, { in: [10, 70] }, true]) {
    await assert.rejects(guards.requireProject(A, id), badRequest, `not an id: ${JSON.stringify(id)}`);
    await assert.rejects(guards.requireEnrollee(A, 300, { projectId: id === undefined || id === null ? 'x' : id }), badRequest);
  }

  assert.deepEqual([...store.read], [], 'the database was never asked');
});

test('an organization with no sub-organizations reaches nothing', async () => {
  const empty = from({ orgContext: { subOrganizationIds: [] } });
  await assert.rejects(guards.requireProject(empty, 10), notFound('Project'));
  await assert.rejects(guards.requireEvent(empty, 100), notFound('Event'));
});

test('an assessment is found only through a course of the caller', async () => {
  assert.equal((await guards.requireAssessment(A, '500')).id, 500);
  assert.equal((await guards.requireAssessment(B, 570)).id, 570);
  await assert.rejects(guards.requireAssessment(A, 570), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(B, 500), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(A, 99999), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(A, 'abc'), badRequest);
});

test('a recorded score is found only when its enrolment and its assessment are both the caller\'s', async () => {
  const scoreNotFound = (error) => error.statusCode === 404 && error.message === 'Score record not found';
  assert.equal((await guards.requireScore(A, 600)).id, 600);
  assert.equal((await guards.requireScore(B, 670)).id, 670);
  // A's enrolment scored on an assessment of B's course, and the reverse:
  // such a score is reached by neither organization.
  for (const crossing of [601, 671]) {
    await assert.rejects(guards.requireScore(A, crossing), scoreNotFound);
    await assert.rejects(guards.requireScore(B, crossing), scoreNotFound);
  }
  await assert.rejects(guards.requireScore(A, 670), scoreNotFound);
  await assert.rejects(guards.requireScore(B, 600), scoreNotFound);
  await assert.rejects(guards.requireScore(A, 99999), scoreNotFound);
});

test('a module named with an event must be a module of the course that event delivers', async () => {
  const eventOnCourseA = { id: 100, courseId: 400 };
  assert.equal((await guards.requireModuleOfEvent(A, eventOnCourseA, '800')).id, 800);
  // A module of another course, a module that does not exist, an event with no course: not found.
  for (const other of [801, 870]) await assert.rejects(guards.requireModuleOfEvent(A, eventOnCourseA, other), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(A, eventOnCourseA, 99999), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(A, { id: 110, courseId: null }, 800), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(A, { id: 110 }, 800), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(A, eventOnCourseA, 'abc'), badRequest);
  // The course always comes from the event record, never from the caller's options.
  assert.deepEqual(await guards.requireModuleOfEvent(A, eventOnCourseA, 800, { where: { courseId: 470 }, select: { id: true } }), { id: 800 });
  // An older event of A that names B's course: B's module is not found for A, and A's event is not B's to use.
  const eventOnCourseB = { id: 111, courseId: 470 };
  await assert.rejects(guards.requireModuleOfEvent(A, eventOnCourseB, 870), notFound('Module'));
  assert.equal((await guards.requireModuleOfEvent(B, eventOnCourseB, 870)).id, 870);
});
