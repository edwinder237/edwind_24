// Run with: node --test tests/unit/scoreCardFields.test.mjs
// The ten score-card routes that a screen asks say what they accept. Here: what their screens really send is saved,
// what isn't sent stays, and a refusal says what is wrong. Whose records they are is in scoreCardRoutes.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
let shared;
useAsSharedClient(() => shared);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // what isn't in the list of a route
  const enrolment = (id, projectId, status) => ({ id, projectId, participantId: `p${id}`, status, note: null });
  store = createSchemaDb({
    participants: [501, 502, 503].map((id) => ({ id: `p${id}`, firstName: `First ${id}`, lastName: 'Person', email: `p${id}@example.test`, sub_organization: 1 })),
    instructors: [{ id: 51, firstName: 'Own', lastName: 'Instructor', sub_organizationId: 1 }, { id: 59, firstName: 'Foreign', lastName: 'Instructor', sub_organizationId: 9 }],
    projects: [{ id: 10, title: 'Project ten', sub_organizationId: 1 }, { id: 11, title: 'Project eleven', sub_organizationId: 1 }],
    // The second one left the project, the third one is in another
    project_participants: [enrolment(501, 10, 'active'), enrolment(502, 10, 'removed'), enrolment(503, 11, 'active')],
    courses: [{ id: 5, title: 'Course five', cuid: 'c5', sub_organizationId: 1 }, { id: 6, title: 'Course six', cuid: 'c6', sub_organizationId: 1 }],
    course_assessments: [
      { id: 71, title: 'Quiz', description: 'In words', courseId: 5, maxScore: 20, passingScore: 70, isActive: true, allowRetakes: true, maxAttempts: 3, scoreStrategy: 'highest', assessmentOrder: 2, createdBy: 'x' },
      { id: 72, title: 'Off', courseId: 5, maxScore: 100, passingScore: 70, isActive: false, allowRetakes: false, maxAttempts: null, scoreStrategy: 'latest', assessmentOrder: 1, createdBy: 'x' },
      { id: 73, title: 'Once', courseId: 5, maxScore: 100, passingScore: 57, isActive: true, allowRetakes: false, maxAttempts: null, scoreStrategy: 'latest', createdBy: 'x' },
    ],
    // The same course in both curriculums of the project
    curriculums: [{ id: 41, title: 'First', sub_organizationId: 1 }, { id: 42, title: 'Second', sub_organizationId: 1 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }, { id: 2, curriculumId: 42, courseId: 5 }, { id: 3, curriculumId: 42, courseId: 6 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 10, curriculumId: 42 }, { id: 3, projectId: 11, curriculumId: 41 }],
    participant_assessment_scores: [502, 503].map((participantId, index) => ({ id: index + 1, courseAssessmentId: 71, participantId, attemptNumber: 1, scoreEarned: 20, scoreMaximum: 20, scorePercentage: 100, passed: true, isCurrent: true, assessmentDate: new Date(0), createdBy: 'x' })),
    project_assessment_config: [],
    curriculum_assessment_config: [],
  });
  shared = store;
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const METHODS = { createAssessment: 'POST', updateAssessment: 'PUT', deleteAssessment: 'DELETE', getCourseAssessments: 'GET', getCurriculumAssessments: 'GET', configureCurriculumOverride: 'POST', toggleAssessmentForProject: 'POST', getProjectAssessments: 'GET', getParticipantScores: 'GET', recordScore: 'POST' };
const routes = Object.fromEntries(await Promise.all(Object.keys(METHODS).map(async (name) => [name, (await import(new URL(`../../src/pages/api/score-cards/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it. A question and a deletion have their fields in the address */
const send = async (name, sent = {}) => {
  const inBody = ['POST', 'PUT'].includes(METHODS[name]);
  const { statusCode: status, body } = await callRoute(routes[name], METHODS[name], { orgContext, query: inBody ? {} : sent, body: inBody ? JSON.parse(JSON.stringify(sent)) : {} });
  return { status, body };
};
/** Refused with the sentence of each field, or the one sentence, and every table as it was */
const refused = async (name, sent, status, says) => {
  const before = structuredClone(store.tables);
  const answer = await send(name, sent);
  assert.deepEqual([answer.status, answer.body.details?.fields ?? answer.body.error], [status, says]);
  for (const [table, rows] of Object.entries(before)) assert.deepEqual(store.tables[table], rows, table);
};
const FIELDS = ['courseId', 'title', 'description', 'maxScore', 'passingScore', 'isActive', 'assessmentOrder', 'allowRetakes', 'maxAttempts', 'scoreStrategy', 'createdBy', 'updatedBy'];
const assessment = (id) => { const row = store.tables.course_assessments.find((one) => one.id === id); return FIELDS.map((name) => row[name] ?? null); };

// ---------- an assessment of a course ----------

// As the window of a course sends it
const FORM = { title: 'Exam', description: '', maxScore: 20, passingScore: 70, allowRetakes: false, maxAttempts: null, scoreStrategy: 'first', assessmentOrder: null, courseId: 5 };

test('a new assessment: as the window sends it, and with what may be left out', async () => {
  // 70 is a percentage, and may be more than the points
  const { status, body } = await send('createAssessment', { ...FORM, createdBy: 'somebody else' });
  assert.equal(status, 201);
  assert.deepEqual(assessment(body.assessment.id), [5, 'Exam', null, 20, 70, true, null, false, null, 'first', 'user_a', null]);

  const short = await send('createAssessment', { courseId: '5', title: 'Short', maxScore: '12.5', passingScore: 66.6, isActive: '', allowRetakes: null, scoreStrategy: '' });
  assert.deepEqual(assessment(short.body.assessment.id), [5, 'Short', null, 12.5, 66.6, true, null, true, null, 'latest', 'user_a', null]);

  const long = 'a'.repeat(20_000);
  const full = await send('createAssessment', { ...FORM, description: long, passingScore: 0, isActive: false, maxAttempts: 0, assessmentOrder: 4, scoreStrategy: 'average' });
  assert.deepEqual(assessment(full.body.assessment.id), [5, 'Exam', long, 20, 0, false, 4, false, 0, 'average', 'user_a', null]);
});

const WRONG = [
  [{ title: 5 }, 'title', 'The title can\'t be read'], [{ description: [] }, 'description', 'The description can\'t be read'],
  [{ maxScore: 'many' }, 'maxScore', 'The maximum score isn\'t a number'], [{ maxScore: -1 }, 'maxScore', 'The maximum score is lower than 0'],
  ...[0, '0', -0].map((maxScore) => [{ maxScore }, 'maxScore', 'The maximum score has to be more than 0']),
  [{ passingScore: 'x' }, 'passingScore', 'The passing score isn\'t a number'], [{ passingScore: -1 }, 'passingScore', 'The passing score is lower than 0'], [{ passingScore: 100.1 }, 'passingScore', 'The passing score is higher than 100'],
  [{ isActive: 'perhaps' }, 'isActive', 'Whether it is active isn\'t a yes or a no'], [{ allowRetakes: 5 }, 'allowRetakes', 'Whether it can be taken again isn\'t a yes or a no'],
  [{ maxAttempts: 'two' }, 'maxAttempts', 'The number of attempts isn\'t a number'], [{ maxAttempts: -1 }, 'maxAttempts', 'The number of attempts is lower than 0'],
  [{ assessmentOrder: 'last' }, 'assessmentOrder', 'Its place in the order isn\'t a number'], [{ scoreStrategy: 'best' }, 'scoreStrategy', 'The score strategy isn\'t one of: latest, highest, average, first'],
];

test('an assessment that can\'t be saved says why', async () => {
  await refused('createAssessment', {}, 400, { courseId: 'The course\'s number is missing', title: 'The title is missing', maxScore: 'The maximum score is missing', passingScore: 'The passing score is missing' });
  // An emptied number comes as null
  await refused('createAssessment', { ...FORM, courseId: 'x', title: '', maxScore: null, passingScore: null }, 400, { courseId: 'The course\'s number isn\'t a number', title: 'The title is missing', maxScore: 'The maximum score is missing', passingScore: 'The passing score is missing' });
  for (const [sent, field, says] of WRONG) {
    await refused('createAssessment', { ...FORM, ...sent }, 400, { [field]: says });
    await refused('updateAssessment', { id: 71, ...sent }, 400, { [field]: says });
  }
  await refused('updateAssessment', { title: 'T' }, 400, { id: 'The assessment\'s number is missing' });
  await refused('updateAssessment', { id: 79, title: 'T' }, 404, 'Assessment not found');
});

test('an older assessment of 0 points: switched on and off as it is, and saved once it has points', async () => {
  store.tables.course_assessments[0].maxScore = 0;
  const before = assessment(71);
  assert.equal((await send('updateAssessment', { id: 71, isActive: false })).status, 200);
  assert.deepEqual(assessment(71), before.with(-1, 'user_a').with(5, false));
  // Its window opens with 100 in place of the 0
  assert.equal((await send('updateAssessment', { ...FORM, id: 71, maxScore: 100 })).status, 200);
  assert.deepEqual(assessment(71).slice(1, 5), ['Exam', null, 100, 70]);
  assert.equal((await send('updateAssessment', { id: 71, maxScore: 0.5 })).status, 200);
  assert.equal(assessment(71)[3], 0.5);
});

test('an assessment is changed: what isn\'t sent stays, and what it needs can\'t be emptied', async () => {
  const before = assessment(71);
  assert.equal((await send('updateAssessment', { id: 71, title: '', maxScore: null, passingScore: null, isActive: null, allowRetakes: '', scoreStrategy: null })).status, 200);
  assert.deepEqual(assessment(71), before.with(-1, 'user_a'));
  // Switched off in the list of a course
  assert.equal((await send('updateAssessment', { id: 71, isActive: false })).status, 200);
  assert.deepEqual(assessment(71), before.with(-1, 'user_a').with(5, false));
  assert.equal((await send('updateAssessment', { id: 71, passingScore: 100 })).status, 200);
  assert.deepEqual(assessment(71), before.with(-1, 'user_a').with(5, false).with(4, 100));
  // From the window, with everything emptied that may be
  assert.equal((await send('updateAssessment', { ...FORM, id: '71', courseId: 6 })).status, 200);
  assert.deepEqual(assessment(71), [5, 'Exam', null, 20, 70, false, null, false, null, 'first', 'x', 'user_a']);
});

test('an assessment is deleted, unless somebody has a score in it', async () => {
  await refused('deleteAssessment', {}, 400, { id: 'The assessment\'s number is missing' });
  await refused('deleteAssessment', { id: 'x' }, 400, { id: 'The assessment\'s number isn\'t a number' });
  await refused('deleteAssessment', { id: '71' }, 400, 'Cannot delete assessment. 2 participant score(s) exist. Consider deactivating instead.');
  assert.equal((await send('deleteAssessment', { id: '72' })).status, 200);
  assert.deepEqual(store.tables.course_assessments.map(({ id }) => id), [71, 73]);
});

test('the assessments of a course: the inactive ones when they are asked, and counts instead of single results', async () => {
  const found = async (sent) => (await send('getCourseAssessments', sent)).body.assessments.map(({ id }) => id).sort();
  assert.deepEqual(await found({ courseId: '5', includeInactive: 'true' }), [71, 72, 73]);
  for (const sent of [{}, { includeInactive: '' }, { includeInactive: 'false' }]) assert.deepEqual(await found({ courseId: '5', ...sent }), [71, 73]);
  // Two people, one of them twice: the lower attempt doesn't count
  store.tables.participant_assessment_scores.push({ ...store.tables.participant_assessment_scores[1], id: 3, attemptNumber: 2, scorePercentage: 10, passed: false, isCurrent: false });
  const { body: { assessments } } = await send('getCourseAssessments', { courseId: '5' });
  const quiz = assessments.find(({ id }) => id === 71);
  assert.deepEqual(quiz.statistics, { totalParticipants: 2, passedCount: 2, failedCount: 0, passRate: '100.0', totalAttempts: 3, averageAttempts: '1.5' });
  assert.equal('participant_scores' in quiz, false);
  await refused('getCourseAssessments', { includeInactive: 'x' }, 400, { courseId: 'The course\'s number is missing', includeInactive: 'Whether the inactive ones are asked too isn\'t a yes or a no' });
});

/** Scores of one assessment: [person, attempt, per cent, passed, counts now, day] */
const scoresOf = (courseAssessmentId, rows) => rows.map(([participantId, attemptNumber, scorePercentage, passed, isCurrent, day = 1]) => ({
  id: courseAssessmentId * 100 + participantId * 10 + attemptNumber, courseAssessmentId, participantId, attemptNumber, scorePercentage, passed, isCurrent, scoreEarned: 1, scoreMaximum: 2, assessmentDate: new Date(Date.UTC(2027, 0, day)), createdBy: 'x'
}));

test('the counts of an assessment: each person by the score that counts now, every attempt, and nothing of another one', async () => {
  store.tables.participant_assessment_scores = [
    // One passed, one failed, one has no result, and two did better or worse before
    ...scoresOf(71, [[501, 1, 90, true, false], [501, 2, 40, false, true], [502, 1, 20, false, false], [502, 2, 80, true, true], [503, 1, 50, null, true]]),
    ...scoresOf(73, [[501, 1, 90, true, true]])
  ];
  const { body: { assessments } } = await send('getCourseAssessments', { courseId: '5' });
  const counts = (id) => { const one = assessments.find((each) => each.id === id); return [one.statistics, one._count.participant_scores]; };
  assert.deepEqual(counts(71), [{ totalParticipants: 3, passedCount: 1, failedCount: 1, passRate: '33.3', totalAttempts: 5, averageAttempts: '1.7' }, 5]);
  assert.deepEqual(counts(73), [{ totalParticipants: 1, passedCount: 1, failedCount: 0, passRate: '100.0', totalAttempts: 1, averageAttempts: '1.0' }, 1]);
  store.tables.participant_assessment_scores = [];
  const { body: none } = await send('getCourseAssessments', { courseId: '5' });
  assert.deepEqual([none.assessments[0].statistics, none.assessments[0]._count.participant_scores], [{ totalParticipants: 0, passedCount: 0, failedCount: 0, passRate: 0, totalAttempts: 0, averageAttempts: 0 }, 0]);
});

// ---------- switched on and off ----------

test('an assessment is switched off and on again for a curriculum and for a project', async () => {
  for (const [name, table, owner, what, number] of [['configureCurriculumOverride', 'curriculum_assessment_config', 'curriculumId', 'curriculum', 41], ['toggleAssessmentForProject', 'project_assessment_config', 'projectId', 'project', 10]]) {
    for (const isActive of [false, true]) {
      assert.equal((await send(name, { [owner]: String(number), courseAssessmentId: 71, isActive })).status, 200, name);
      assert.deepEqual(store.tables[table].map((row) => [row[owner], row.courseAssessmentId, row.isActive, row.createdBy, row.updatedBy ?? null]), [[number, 71, isActive, 'user_a', isActive ? 'user_a' : null]]);
    }
    await refused(name, {}, 400, { [owner]: `The ${what}'s number is missing`, courseAssessmentId: 'The assessment\'s number is missing', isActive: 'Whether it is active is missing' });
    await refused(name, { [owner]: 'x', courseAssessmentId: 'y', isActive: 'z' }, 400, { [owner]: `The ${what}'s number isn't a number`, courseAssessmentId: 'The assessment\'s number isn\'t a number', isActive: 'Whether it is active isn\'t a yes or a no' });
  }
});

test('a switch used for the first time by two at the same moment: one is saved, and the other answer says so', async () => {
  for (const [name, table, owner] of [['configureCurriculumOverride', 'curriculum_assessment_config', { curriculumId: 41 }], ['toggleAssessmentForProject', 'project_assessment_config', { projectId: 10 }]]) {
    const answers = await Promise.all([false, true].map((isActive) => send(name, { ...owner, courseAssessmentId: 71, isActive })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409], name);
    assert.equal(answers.find(({ status }) => status === 409).body.error, 'This assessment was switched at the same moment. Reload the page to see how it is now');
    assert.deepEqual(store.tables[table].map(({ isActive }) => isActive), [answers[0].status !== 200], name);
  }
});

test('the assessments of a curriculum, with its own switch', async () => {
  await send('configureCurriculumOverride', { curriculumId: 41, courseAssessmentId: 71, isActive: false });
  const switches = async (curriculumId) => (await send('getCurriculumAssessments', { curriculumId })).body.assessmentsByCourse.map(({ courseId, assessments }) => [courseId, assessments.map(({ id, effectiveIsActive }) => [id, effectiveIsActive])]);
  assert.deepEqual(await switches('41'), [[5, [[72, false], [71, false], [73, true]]]]);
  assert.deepEqual(await switches('42'), [[5, [[72, false], [71, true], [73, true]]], [6, []]]);
  await refused('getCurriculumAssessments', {}, 400, { curriculumId: 'The curriculum\'s number is missing' });
  await refused('getCurriculumAssessments', { curriculumId: '4x' }, 400, { curriculumId: 'The curriculum\'s number isn\'t a number' });
});

// ---------- scores ----------

test('the results of a project: the newest score that counts now, and the earlier attempts only as their number', async () => {
  const shown = async (rows) => {
    store.tables.participant_assessment_scores = scoresOf(71, rows);
    const [{ completed, averageScore, passingRate, participantScores: [person] }] = (await send('getProjectAssessments', { projectId: '10' })).body.projectAssessments;
    return [completed, averageScore, passingRate, person.score, person.status, person.attempts, person.completionDate];
  };
  assert.deepEqual(await shown([[501, 1, 90, true, false, 1], [501, 2, 40, false, true, 2]]), [1, 40, 0, 40, 'Failed', 2, '2027-01-02']);
  assert.deepEqual(await shown([[501, 1, 40, false, true, 1], [501, 2, 90, true, true, 2]]), [2, 65, 50, 90, 'Passed', 2, '2027-01-02'], 'from before only one of them counted');
  assert.deepEqual(await shown([[501, 1, 90, true, false, 1]]), [0, 0, 0, null, 'In Progress', 1, null]);
});

test('the results of a project: each assessment once, and only the people who are in it', async () => {
  await send('recordScore', { courseAssessmentId: 71, participantId: 501, scoreEarned: 10, scoreMaximum: 20 });
  const { body } = await send('getProjectAssessments', { projectId: '10' });
  assert.deepEqual([body.totalParticipants, body.totalAssessments], [1, 2]);
  assert.deepEqual(body.projectAssessments.map(({ id, completed, averageScore, passingRate, participantScores }) => [id, completed, averageScore, passingRate, participantScores.map((one) => [one.participantId, one.score, one.status])]), [
    [71, 1, 50, 0, [[501, 50, 'Failed']]],
    [73, 0, 0, 0, [[501, null, 'Not Started']]],
  ]);
  await refused('getProjectAssessments', {}, 400, { projectId: 'The project\'s number is missing' });
  await refused('getProjectAssessments', { projectId: 'x' }, 400, { projectId: 'The project\'s number isn\'t a number' });
});

test('the results of one person: those of one course, and the current ones only', async () => {
  for (const scoreEarned of [18, 10]) await send('recordScore', { courseAssessmentId: 71, participantId: 501, scoreEarned, scoreMaximum: 20 });
  const found = async (sent) => { const { body } = await send('getParticipantScores', { participantId: '501', ...sent }); return [body.scores.map((score) => score.attemptNumber).sort(), body.totalScores, body.totalAssessments, [...new Set(body.scores.map((score) => score.participant.id))]]; };
  for (const sent of [{}, { courseId: '', currentOnly: '' }, { courseId: '5', currentOnly: 'false' }]) assert.deepEqual(await found(sent), [[1, 2], 2, 2, [501]]);
  assert.deepEqual(await found({ currentOnly: 'true' }), [[1], 1, 2, [501]]);
  assert.deepEqual(await found({ courseId: '6' }), [[], 0, 2, []]);
  await refused('getParticipantScores', { courseId: 'x', currentOnly: 'x' }, 400, { participantId: 'The participant\'s number in the project is missing', courseId: 'The course\'s number isn\'t a number', currentOnly: 'Whether only the current scores are asked isn\'t a yes or a no' });
});

// As a participant's window sends it
const SCORE = { courseAssessmentId: 71, participantId: 501, scoreEarned: 14, scoreMaximum: 20, feedback: '', assessmentDate: '2027-01-05', instructorId: null };
const scores = (assessmentId = 71) => store.tables.participant_assessment_scores.filter((score) => score.participantId === 501 && score.courseAssessmentId === assessmentId);

test('a score is saved as the window sends it, and the one that counts follows the strategy', async () => {
  const { status, body } = await send('recordScore', SCORE);
  assert.deepEqual([status, body.attemptNumber, body.score.passed], [201, 1, true]);
  const [{ id, createdAt, updatedAt, ...saved }] = scores();
  assert.deepEqual(saved, { courseAssessmentId: 71, participantId: 501, instructorId: null, attemptNumber: 1, scoreEarned: 14, scoreMaximum: 20, scorePercentage: 70, passed: true, isOverridden: false, feedback: null, assessmentDate: new Date('2027-01-05'), isCurrent: true, createdBy: 'user_a' });

  // By hand, without a day: now
  const before = Date.now();
  const long = 'b'.repeat(20_000);
  await send('recordScore', { courseAssessmentId: '71', participantId: '501', instructorId: '51', scoreEarned: '12.5', scoreMaximum: '20', feedback: long });
  const second = scores()[1];
  assert.deepEqual([second.attemptNumber, second.scoreEarned, second.scorePercentage, second.passed, second.instructorId, second.feedback], [2, 12.5, 62.5, false, 51, long]);
  assert.ok(second.assessmentDate >= before && second.assessmentDate <= Date.now());

  const counts = () => scores().map((score) => score.isCurrent);
  assert.deepEqual(counts(), [true, false], 'the highest');
  for (const [scoreStrategy, expected] of [['latest', [false, false, true]], ['first', [true, false, false, false]], ['average', [false, false, false, false, true]]]) {
    Object.assign(store.tables.course_assessments[0], { scoreStrategy, maxAttempts: 0 });
    await send('recordScore', { ...SCORE, scoreEarned: 1 });
    assert.deepEqual(counts(), expected, scoreStrategy);
  }
});

test('a score on the limit has passed, and one under it hasn\'t', async () => {
  for (const [scoreEarned, scoreMaximum, passingScore, passed] of [[57, 100, 57, true], [56.9, 100, 57, false], [29, 50, 58, true], [14, 20, 70, true], [13, 20, 70, false], [333, 1000, 33.3, true], [0, 20, 0, true], [20, 20, 100, true]]) {
    store.tables.participant_assessment_scores.length = 0;
    store.tables.course_assessments[2].passingScore = passingScore;
    await send('recordScore', { courseAssessmentId: 73, participantId: 501, scoreEarned, scoreMaximum });
    assert.equal(scores(73)[0].passed, passed, `${scoreEarned} of ${scoreMaximum}, ${passingScore} %`);
  }
});

test('a score that can\'t be saved says why', async () => {
  await refused('recordScore', {}, 400, { courseAssessmentId: 'The assessment\'s number is missing', participantId: 'The participant\'s number in the project is missing', scoreEarned: 'The score is missing', scoreMaximum: 'The maximum score is missing' });
  await refused('recordScore', { courseAssessmentId: 'x', participantId: 'x', instructorId: 'x', scoreEarned: 'x', scoreMaximum: 'x', feedback: 5, assessmentDate: 'x' }, 400, {
    courseAssessmentId: 'The assessment\'s number isn\'t a number', participantId: 'The participant\'s number in the project isn\'t a number', instructorId: 'The instructor\'s number isn\'t a number', scoreEarned: 'The score isn\'t a number', scoreMaximum: 'The maximum score isn\'t a number', feedback: 'The feedback can\'t be read', assessmentDate: 'The day can\'t be read',
  });
  await refused('recordScore', { ...SCORE, scoreEarned: -1, scoreMaximum: -1 }, 400, { scoreEarned: 'The score is lower than 0', scoreMaximum: 'The maximum score is lower than 0' });
  await refused('recordScore', { ...SCORE, scoreEarned: 0, scoreMaximum: 0 }, 400, 'The maximum score of this assessment is 0');
  await refused('recordScore', { ...SCORE, scoreEarned: 20.5 }, 400, 'Score earned cannot exceed score maximum');
  await refused('recordScore', { ...SCORE, instructorId: 59 }, 404, 'Instructor not found');
  await refused('recordScore', { ...SCORE, participantId: 502 }, 404, 'This person isn\'t in the project any more');
  await send('recordScore', { ...SCORE, courseAssessmentId: 73 });
  await refused('recordScore', { ...SCORE, courseAssessmentId: 73 }, 400, 'Retakes are not allowed for this assessment');
  for (let attempt = 1; attempt <= 3; attempt += 1) assert.equal((await send('recordScore', SCORE)).status, 201);
  await refused('recordScore', SCORE, 400, 'Maximum attempts (3) exceeded');
});

test('two scores at the same moment: one is saved, and the other answer says so in plain words', async () => {
  // As in the real one: a score with the same number of attempt waits until the other one is saved
  const inOrder = store.db.$transaction;
  let last = Promise.resolve();
  store.db.$transaction = (work) => (last = last.catch(() => {}).then(() => inOrder(work)));
  const answers = await Promise.all([SCORE, { ...SCORE, scoreEarned: 3 }].map((sent) => send('recordScore', sent)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409]);
  const { body } = answers.find(({ status }) => status === 409);
  assert.equal(body.error, 'A score for this person was saved at the same moment. Look at it before you record another one');
  assert.deepEqual(scores().map((score) => [score.attemptNumber, score.isCurrent]), [[1, true]]);
  assert.equal((await send('recordScore', SCORE)).body.attemptNumber, 2, 'and another one afterwards is the next attempt');
});

test('a score and the mark of the one that counts are saved together, or not at all', async () => {
  const before = structuredClone(store.tables.participant_assessment_scores);
  const again = () => { store.tables.participant_assessment_scores.length = 0; store.tables.participant_assessment_scores.push(...structuredClone(before)); };
  const counted = { calls: 0 };
  shared = { db: failingAt(store.db, 0, null, counted) };
  assert.equal((await send('recordScore', SCORE)).status, 201);

  const saved = [];
  for (let at = 1; at <= counted.calls; at += 1) {
    again();
    shared = { db: failingAt(store.db, at, new Error('the database went away')) };
    await assert.rejects(send('recordScore', SCORE), /the database went away/, `call ${at}`);
    // Nothing of it, or all of it: then only the answer failed
    saved.push(scores().map((score) => score.isCurrent));
  }
  assert.deepEqual(saved.filter((marks) => marks.length > 0), [[true], [true]]);

  again();
  shared = store;
  const steps = stepsOfTransactions(store.db);
  await send('recordScore', SCORE);
  assert.deepEqual(steps.map((asked) => asked.map(([what]) => what.replace('participant_assessment_scores.', ''))), [['course_assessments.count', 'project_participants.count', 'create', 'findMany', 'updateMany', 'update']]);
});
