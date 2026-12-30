// Run with: node --test tests/unit/scoreCardRoutes.test.mjs
// Calls the fourteen score-card route handlers with an in-memory database that follows the
// schema. Organization A has sub-organizations 1 and 2, organization B has 9. Everything of
// B's carries the word "Foreign", so an answer to A must never contain it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a' };
const B = { subOrganizationIds: [9], userId: 'user_b', organizationId: 'org-b' };

let store;
function reset() {
  const score = (id, courseAssessmentId, participantId, scorePercentage, more = {}) => ({
    id, courseAssessmentId, participantId, attemptNumber: 1, scoreEarned: scorePercentage, scoreMaximum: 100, scorePercentage, passed: true, isCurrent: true, assessmentDate: new Date(id), ...more
  });
  store = createSchemaDb({
    participants: [
      { id: 'pa', firstName: 'Own', lastName: 'Person', email: 'own@example.test', sub_organization: 1 },
      { id: 'pb', firstName: 'Visiting', lastName: 'Person', email: 'visiting@example.test', sub_organization: 9 }
    ],
    instructors: [{ id: 51, firstName: 'Own', lastName: 'Instructor', sub_organizationId: 1 }, { id: 59, firstName: 'Foreign', lastName: 'Instructor', sub_organizationId: 9 }],
    projects: [{ id: 10, title: 'Project ten', sub_organizationId: 1 }, { id: 90, title: 'Foreign project', sub_organizationId: 9 }],
    project_participants: [
      { id: 501, projectId: 10, participantId: 'pa', status: 'active' },
      { id: 591, projectId: 90, participantId: 'pb', status: 'active' }
    ],
    courses: [{ id: 5, title: 'Course five', sub_organizationId: 2 }, { id: 95, title: 'Foreign course', sub_organizationId: 9 }],
    course_assessments: [
      { id: 71, title: 'Quiz one', courseId: 5, maxScore: 100, passingScore: 70, isActive: true, allowRetakes: true, scoreStrategy: 'latest' },
      { id: 72, title: 'Never taken', courseId: 5, maxScore: 100, passingScore: 70, isActive: true },
      { id: 79, title: 'Foreign assessment', courseId: 95, maxScore: 100, passingScore: 70, isActive: true },
      { id: 80, title: 'Foreign, never taken', courseId: 95, maxScore: 100, passingScore: 70, isActive: true }
    ],
    // A's curriculum holds B's course too, as older screens allowed
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }, { id: 49, title: 'Foreign curriculum', sub_organizationId: 9 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }, { id: 2, curriculumId: 41, courseId: 95 }, { id: 9, curriculumId: 49, courseId: 95 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 9, projectId: 90, curriculumId: 49 }],
    participant_assessment_scores: [
      score(1, 71, 501, 80),
      // Older scores that join the two organizations, one each way
      score(2, 79, 501, 90, { feedback: 'Foreign feedback' }),
      score(3, 71, 591, 20, { feedback: 'Foreign feedback', passed: false }),
      score(4, 79, 591, 85, { feedback: 'Foreign feedback' })
    ],
    project_assessment_config: [{ id: 1, projectId: 10, courseAssessmentId: 71, isActive: true }, { id: 9, projectId: 90, courseAssessmentId: 71, isActive: false }],
    curriculum_assessment_config: [{ id: 1, curriculumId: 41, courseAssessmentId: 71, isActive: true }, { id: 9, curriculumId: 49, courseAssessmentId: 71, isActive: false }]
  });
}
reset();
useAsSharedClient(() => store);

const names = [
  'createAssessment', 'updateAssessment', 'deleteAssessment', 'getCourseAssessments', 'getCurriculumAssessments', 'getAssessmentStatus', 'getAttemptHistory',
  'getParticipantScores', 'getProjectAssessments', 'configureCurriculumOverride', 'configureProjectOverride', 'toggleAssessmentForProject', 'recordScore', 'overrideScore'
];
const route = {};
for (const name of names) route[name] = (await import(new URL(`../../src/pages/api/score-cards/${name}.js`, import.meta.url).href)).default;

const snapshot = () => structuredClone(Object.fromEntries(Object.entries(store.tables).filter(([, rows]) => rows.length > 0)));
async function call(orgContext, name, method, values) {
  const inQuery = method === 'GET' || method === 'DELETE';
  const res = await callRoute(route[name], method, { [inQuery ? 'query' : 'body']: values, orgContext });
  res.text = JSON.stringify(res.body);
  return res;
}

const scored = { scoreEarned: 90, scoreMaximum: 100 };
// Each route with a request of A's own, and the same with ids of B's in it
const REQUESTS = [
  ['createAssessment', 'POST', { courseId: 5, title: 'New' }, [{ courseId: 95, title: 'New' }]],
  ['updateAssessment', 'PUT', { id: 71, title: 'Renamed' }, [{ id: 79, title: 'Renamed' }]],
  ['deleteAssessment', 'DELETE', { id: '72' }, [{ id: '80' }, { id: '79' }]],
  ['getCourseAssessments', 'GET', { courseId: '5' }, [{ courseId: '95' }]],
  ['getCurriculumAssessments', 'GET', { curriculumId: '41' }, [{ curriculumId: '49' }]],
  ['getAssessmentStatus', 'GET', { assessmentId: '71', projectId: '10' }, [{ assessmentId: '79' }, { assessmentId: '71', projectId: '90' }, { assessmentId: '71', curriculumId: '49' }]],
  ['getAttemptHistory', 'GET', { assessmentId: '71', participantId: '501' }, [{ assessmentId: '79', participantId: '591' }, { assessmentId: '79', participantId: '501' }, { assessmentId: '71', participantId: '591' }]],
  ['getParticipantScores', 'GET', { participantId: '501' }, [{ participantId: '591' }]],
  ['getProjectAssessments', 'GET', { projectId: '10' }, [{ projectId: '90' }]],
  ['configureCurriculumOverride', 'POST', { curriculumId: 41, courseAssessmentId: 72, isActive: false }, [{ curriculumId: 49, courseAssessmentId: 72, isActive: false }, { curriculumId: 41, courseAssessmentId: 79, isActive: false }]],
  ['configureProjectOverride', 'POST', { projectId: 10, courseAssessmentId: 72, isActive: false }, [{ projectId: 90, courseAssessmentId: 72, isActive: false }, { projectId: 10, courseAssessmentId: 79, isActive: false }]],
  ['toggleAssessmentForProject', 'POST', { projectId: 10, courseAssessmentId: 71, isActive: false }, [{ projectId: 90, courseAssessmentId: 71, isActive: true }, { projectId: 10, courseAssessmentId: 79, isActive: false }]],
  ['recordScore', 'POST', { courseAssessmentId: 71, participantId: 501, instructorId: 51, ...scored }, [
    { courseAssessmentId: 79, participantId: 591, ...scored }, { courseAssessmentId: 79, participantId: 501, ...scored },
    { courseAssessmentId: 71, participantId: 591, ...scored }, { courseAssessmentId: 71, participantId: 501, instructorId: 59, ...scored }
  ]],
  ['overrideScore', 'PUT', { scoreId: 1, passed: false, overrideReason: 'Checked by hand' }, [2, 3, 4].map((scoreId) => ({ scoreId, passed: scoreId === 3, overrideReason: 'Checked by hand' }))]
];

test('every score-card route is in the list', () => {
  assert.deepEqual(REQUESTS.map(([name]) => name).sort(), [...names].sort());
});

for (const [name, method, own, foreign] of REQUESTS) {
  test(`${name}: works on the organization's own records and shows nothing of another's`, async () => {
    reset();
    const res = await call(A, name, method, own);
    assert.ok([200, 201].includes(res.statusCode), `${res.statusCode} ${res.text}`);
    assert.doesNotMatch(res.text, /Foreign/);
  });

  test(`${name}: records of another organization are not found, and nothing changes`, async () => {
    for (const values of foreign) {
      reset();
      const before = snapshot();
      const res = await call(A, name, method, values);
      assert.equal(res.statusCode, 404, `${JSON.stringify(values)} answered ${res.statusCode} ${res.text}`);
      assert.doesNotMatch(res.text, /Foreign/);
      assert.deepEqual(snapshot(), before, JSON.stringify(values));
    }
  });
}

test('a course\'s assessments: scores and settings of another organization are not counted', async () => {
  reset();
  const { body } = await call(A, 'getCourseAssessments', 'GET', { courseId: '5' });
  const quiz = body.assessments.find((assessment) => assessment.id === 71);
  assert.deepEqual(quiz.participant_scores.map((score) => score.participantId), [501]);
  assert.deepEqual(quiz._count, { participant_scores: 1, curriculum_overrides: 1, project_overrides: 1 });
  assert.deepEqual([quiz.statistics.totalParticipants, quiz.statistics.failedCount], [1, 0]);
});

test('a curriculum\'s, a project\'s and a participant\'s assessments: only those of the organization\'s own courses', async () => {
  reset();
  const curriculum = await call(A, 'getCurriculumAssessments', 'GET', { curriculumId: '41' });
  assert.deepEqual(curriculum.body.assessmentsByCourse.map((course) => [course.courseId, course.assessments.map((a) => a.id)]), [[5, [71, 72]]]);
  const project = await call(A, 'getProjectAssessments', 'GET', { projectId: '10' });
  assert.deepEqual(project.body.projectAssessments.map((a) => a.id), [71, 72]);
  const person = await call(A, 'getParticipantScores', 'GET', { participantId: '501' });
  assert.deepEqual([person.body.scores.map((s) => s.id), person.body.groupedByAssessment.map((g) => g.assessment.id)], [[1], [71, 72]]);
  // Naming B's course does not bring its scores back
  assert.deepEqual((await call(A, 'getParticipantScores', 'GET', { participantId: '501', courseId: '95' })).body.scores, []);
});

test('the other organization still works with its own', async () => {
  reset();
  assert.equal((await call(B, 'getAttemptHistory', 'GET', { assessmentId: '79', participantId: '591' })).statusCode, 200);
  assert.equal((await call(B, 'overrideScore', 'PUT', { scoreId: 4, passed: false, overrideReason: 'Checked by hand' })).statusCode, 200);
  assert.equal(store.tables.participant_assessment_scores.find((score) => score.id === 4).passed, false);
});

test('a recorded score is stored as the next attempt of that person on that assessment', async () => {
  reset();
  await call(A, 'recordScore', 'POST', { courseAssessmentId: 71, participantId: 501, instructorId: 51, ...scored });
  const own = store.tables.participant_assessment_scores.filter((score) => score.courseAssessmentId === 71 && score.participantId === 501);
  assert.deepEqual(own.map((score) => [score.attemptNumber, score.isCurrent, score.instructorId ?? null]), [[1, false, null], [2, true, 51]]);
  assert.deepEqual(store.tables.participant_assessment_scores.filter((score) => score.participantId === 591).map((score) => score.isCurrent), [true, true]);
});
