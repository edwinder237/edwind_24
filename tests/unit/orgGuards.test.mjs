// Run with: node --test tests/unit/orgGuards.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrgGuards } from '../../src/lib/api/orgGuardsCore.js';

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
    { id: 400, sub_organizationId: 2 },
    { id: 470, sub_organizationId: 7 }
  ],
  modules: [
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

// A stand-in database client: just enough of findFirst for the filters the guards build.
function standInClient(data = DATA) {
  const seen = [];
  const matches = (row, where) =>
    Object.entries(where).every(([key, condition]) => {
      if (key === 'project') {
        const project = data.projects.find((p) => p.id === row.projectId);
        return Boolean(project) && matches(project, condition);
      }
      if (key === 'course') {
        const course = data.courses.find((c) => c.id === row.courseId);
        return Boolean(course) && matches(course, condition);
      }
      if (key === 'participant') {
        const enrolment = data.project_participants.find((e) => e.id === row.participantId);
        return Boolean(enrolment) && matches(enrolment, condition);
      }
      if (key === 'courseAssessment') {
        const assessment = data.course_assessments.find((a) => a.id === row.courseAssessmentId);
        return Boolean(assessment) && matches(assessment, condition);
      }
      if (condition && typeof condition === 'object' && Array.isArray(condition.in)) {
        return condition.in.includes(row[key]);
      }
      return row[key] === condition;
    });
  const model = (name) => ({
    findFirst: async (query) => {
      seen.push({ model: name, query });
      const row = data[name].find((candidate) => matches(candidate, query.where));
      return row ? { ...row } : null;
    }
  });
  return {
    seen,
    projects: model('projects'),
    events: model('events'),
    groups: model('groups'),
    project_participants: model('project_participants'),
    course_assessments: model('course_assessments'),
    modules: model('modules'),
    participant_assessment_scores: model('participant_assessment_scores')
  };
}

const notFound = (what) => (error) => error.statusCode === 404 && error.message === `${what} not found`;
const badRequest = (error) => error.statusCode === 400;

test('a project of the caller\'s organization is returned, in any of its sub-organizations', async () => {
  const { requireProject } = createOrgGuards(standInClient());
  assert.equal((await requireProject(ORG_A, 10)).title, 'A one');
  assert.equal((await requireProject(ORG_A, '11')).title, 'A two');
  assert.equal((await requireProject(ORG_B, 70)).title, 'B one');
});

test('another organization\'s project is not found, exactly like one that does not exist', async () => {
  const { requireProject } = createOrgGuards(standInClient());
  await assert.rejects(requireProject(ORG_A, 70), notFound('Project'));
  await assert.rejects(requireProject(ORG_B, 10), notFound('Project'));
  await assert.rejects(requireProject(ORG_A, 999), notFound('Project'));

  // The two refusals are indistinguishable.
  const foreign = await requireProject(ORG_A, 70).catch((error) => error);
  const missing = await requireProject(ORG_A, 999).catch((error) => error);
  assert.deepEqual([foreign.statusCode, foreign.message, foreign.code], [missing.statusCode, missing.message, missing.code]);
});

test('events, groups and enrolments are found only through a project of the caller', async () => {
  const guards = createOrgGuards(standInClient());

  assert.equal((await guards.requireEvent(ORG_A, 100)).id, 100);
  assert.equal((await guards.requireGroup(ORG_A, 200)).id, 200);
  assert.equal((await guards.requireEnrollee(ORG_A, 300)).id, 300);

  await assert.rejects(guards.requireEvent(ORG_A, 700), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_A, 270), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(ORG_A, 370), notFound('Participant'));

  await assert.rejects(guards.requireEvent(ORG_B, 100), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_B, 200), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(ORG_B, 300), notFound('Participant'));
});

test('with a project named, the child must be in that very project', async () => {
  const guards = createOrgGuards(standInClient());

  assert.equal((await guards.requireEnrollee(ORG_A, 300, { projectId: 10 })).id, 300);
  assert.equal((await guards.requireEvent(ORG_A, 100, { projectId: '10' })).id, 100);
  assert.equal((await guards.requireGroup(ORG_A, 200, { projectId: 10 })).id, 200);

  // The caller's own records, but of their other project: not this project's.
  await assert.rejects(guards.requireEnrollee(ORG_A, 311, { projectId: 10 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(ORG_A, 110, { projectId: 10 }), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_A, 200, { projectId: 11 }), notFound('Group'));

  // Naming another organization's project does not open its children.
  await assert.rejects(guards.requireEnrollee(ORG_A, 370, { projectId: 70 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(ORG_A, 700, { projectId: 70 }), notFound('Event'));
});

test('the organization always comes from the caller\'s context, never from what the route passes', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);

  // A route cannot widen the lookup through the options: only select and include are passed on.
  await assert.rejects(
    guards.requireProject(ORG_A, 70, { where: { id: 70 }, sub_organizationId: 7, subOrganizationIds: [7] }),
    notFound('Project')
  );
  await guards.requireProject(ORG_A, 10, { select: { id: true }, include: { groups: true }, where: { id: 70 } });

  for (const { query } of client.seen) {
    assert.deepEqual(query.where.sub_organizationId, { in: [1, 2] });
    assert.deepEqual(Object.keys(query).filter((key) => !['where', 'select', 'include'].includes(key)), []);
  }
  assert.deepEqual(client.seen.at(-1).query, { where: { id: 10, sub_organizationId: { in: [1, 2] } }, select: { id: true }, include: { groups: true } });
});

test('without a usable organization context, or with something that is not an id, nothing is looked up', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);

  for (const req of [undefined, null, {}, { orgContext: null }, { orgContext: {} }, { orgContext: { subOrganizationIds: '1,2' } },
    { orgContext: { subOrganizationIds: [1, '2'] } }]) {
    await assert.rejects(guards.requireProject(req, 10), badRequest);
    await assert.rejects(guards.requireEvent(req, 100), badRequest);
    await assert.rejects(guards.requireGroup(req, 200), badRequest);
    await assert.rejects(guards.requireEnrollee(req, 300), badRequest);
  }

  for (const id of [undefined, null, '', 0, -10, '10abc', '10 OR 1=1', 1.5, [10], { id: 10 }, { in: [10, 70] }, true]) {
    await assert.rejects(guards.requireProject(ORG_A, id), badRequest, `not an id: ${JSON.stringify(id)}`);
    await assert.rejects(guards.requireEnrollee(ORG_A, 300, { projectId: id === undefined || id === null ? 'x' : id }), badRequest);
  }

  assert.deepEqual(client.seen, [], 'the database was never asked');
});

test('an organization with no sub-organizations reaches nothing', async () => {
  const guards = createOrgGuards(standInClient());
  const empty = { orgContext: { subOrganizationIds: [] } };
  await assert.rejects(guards.requireProject(empty, 10), notFound('Project'));
  await assert.rejects(guards.requireEvent(empty, 100), notFound('Event'));
});

test('an assessment is found only through a course of the caller', async () => {
  const guards = createOrgGuards(standInClient());
  assert.equal((await guards.requireAssessment(ORG_A, '500')).id, 500);
  assert.equal((await guards.requireAssessment(ORG_B, 570)).id, 570);
  await assert.rejects(guards.requireAssessment(ORG_A, 570), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(ORG_B, 500), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(ORG_A, 99999), notFound('Assessment'));
  await assert.rejects(guards.requireAssessment(ORG_A, 'abc'), badRequest);
});

test('a recorded score is found only when its enrolment and its assessment are both the caller\'s', async () => {
  const guards = createOrgGuards(standInClient());
  const scoreNotFound = (error) => error.statusCode === 404 && error.message === 'Score record not found';
  assert.equal((await guards.requireScore(ORG_A, 600)).id, 600);
  assert.equal((await guards.requireScore(ORG_B, 670)).id, 670);
  // A's enrolment scored on an assessment of B's course, and the reverse:
  // such a score is reached by neither organization.
  for (const crossing of [601, 671]) {
    await assert.rejects(guards.requireScore(ORG_A, crossing), scoreNotFound);
    await assert.rejects(guards.requireScore(ORG_B, crossing), scoreNotFound);
  }
  await assert.rejects(guards.requireScore(ORG_A, 670), scoreNotFound);
  await assert.rejects(guards.requireScore(ORG_B, 600), scoreNotFound);
  await assert.rejects(guards.requireScore(ORG_A, 99999), scoreNotFound);
});

test('the new guards take the organization from the caller\'s context too', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);
  await guards.requireAssessment(ORG_A, 500, { where: { id: 570 }, select: { id: true } });
  await guards.requireScore(ORG_A, 600, { where: { id: 670 } });
  assert.deepEqual(client.seen.map((call) => call.query.where), [
    { id: 500, course: { sub_organizationId: { in: [1, 2] } } },
    {
      id: 600,
      participant: { project: { sub_organizationId: { in: [1, 2] } } },
      courseAssessment: { course: { sub_organizationId: { in: [1, 2] } } }
    }
  ]);
  assert.deepEqual(client.seen[0].query.select, { id: true });
});

test('a module named with an event must be a module of the course that event delivers', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);
  const eventOnCourseA = { id: 100, courseId: 400 };
  assert.equal((await guards.requireModuleOfEvent(ORG_A, eventOnCourseA, '800')).id, 800);
  // A module of another course, a module that does not exist, an event with no course: not found.
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, eventOnCourseA, 870), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, eventOnCourseA, 99999), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, { id: 110, courseId: null }, 800), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, { id: 110 }, 800), notFound('Module'));
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, eventOnCourseA, 'abc'), badRequest);
  // The course always comes from the event record, never from the caller's options.
  await guards.requireModuleOfEvent(ORG_A, eventOnCourseA, 800, { where: { courseId: 470 }, select: { id: true } });
  assert.deepEqual(client.seen.at(-1).query, {
    where: { id: 800, courseId: 400, course: { sub_organizationId: { in: [1, 2] } } },
    select: { id: true }
  });
  // An older event of A that names B's course: B's module is not found for A, and A's event is not B's to use.
  const eventOnCourseB = { id: 111, courseId: 470 };
  await assert.rejects(guards.requireModuleOfEvent(ORG_A, eventOnCourseB, 870), notFound('Module'));
  assert.equal((await guards.requireModuleOfEvent(ORG_B, eventOnCourseB, 870)).id, 870);
});
