// Run with: node --test tests/unit/projectAreaRoutes.test.mjs
// Calls fifteen project route handlers with an in-memory database that follows the schema.
// Organization A has sub-organizations 1 and 2, organization B has 9. Everything of B's
// carries the word "Foreign", so an answer to A must never contain it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

// Two routes ask the sign-in provider for the signed-in user. Answered here: no test
// reaches the network.
process.env.WORKOS_API_KEY ||= 'sk_test_placeholder';
globalThis.fetch = async (url) => {
  const id = String(url).split('/').pop();
  return new Response(JSON.stringify({ object: 'user', id, email: `${id}@example.test` }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a' };
const B = { subOrganizationIds: [9], userId: 'user_b', organizationId: 'org-b' };

const DAY = new Date('2027-01-05T00:00:00Z');
let store;
function reset() {
  store = createSchemaDb({
    training_recipients: [{ id: 31, name: 'Recipient', sub_organizationId: 1 }, { id: 32, name: 'Second', sub_organizationId: 2 }, { id: 39, name: 'Foreign recipient', sub_organizationId: 9 }],
    sub_organization_participant_role: [
      { id: 61, title: 'Lead', sub_organizationId: 1, isActive: true }, { id: 62, title: 'Coach', sub_organizationId: 2, isActive: true }, { id: 69, title: 'Foreign role', sub_organizationId: 9, isActive: true }
    ],
    participants: [
      { id: 'pa', firstName: 'Own', lastName: 'Person', email: 'own@example.test', sub_organization: 1, roleId: 61, trainingRecipientId: 31 },
      { id: 'pa2', firstName: 'Not in the course', lastName: 'Person', email: 'second@example.test', sub_organization: 1 },
      { id: 'pb', firstName: 'Visiting', lastName: 'Person', email: 'visiting@example.test', sub_organization: 9, roleId: 69, trainingRecipientId: 39 }
    ],
    // 10 and 11 are A's, 90 is B's. The visiting person is enrolled in A's project 10 too.
    projects: [
      { id: 10, title: 'Project ten', sub_organizationId: 1, trainingRecipientId: 31, language: 'en' },
      { id: 11, title: 'Project eleven', sub_organizationId: 2 },
      { id: 90, title: 'Foreign project', sub_organizationId: 9, trainingRecipientId: 39 }
    ],
    project_settings: [90, 10].map((projectId) => ({
      id: projectId, projectId, startDate: new Date('2027-01-04T00:00:00'), endDate: new Date('2027-03-01T00:00:00'), startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00',
      timezone: projectId === 10 ? 'UTC' : 'Europe/Paris', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
    })),
    project_participants: [
      { id: 501, projectId: 10, participantId: 'pa', status: 'active' },
      { id: 503, projectId: 10, participantId: 'pb', status: 'active' },
      { id: 504, projectId: 10, participantId: 'pa2', status: 'active' },
      { id: 511, projectId: 11, participantId: 'pa', status: 'active' },
      { id: 591, projectId: 90, participantId: 'pb', status: 'active' }
    ],
    instructors: [
      { id: 51, firstName: 'Own', lastName: 'Instructor', email: 'i@example.test', phone: '1', hourlyRate: 10, sub_organizationId: 1 },
      { id: 52, firstName: 'Second', lastName: 'Instructor', email: 'j@example.test', sub_organizationId: 2 },
      { id: 59, firstName: 'Visiting', lastName: 'Instructor', email: 'v@example.test', phone: 'Foreign phone', bio: 'Foreign bio', hourlyRate: 99, sub_organizationId: 9 }
    ],
    // Older links: B's instructor, topic and curriculum on A's project, B's course in A's curriculum and event
    project_instructors: [{ id: 1, projectId: 10, instructorId: 51, instructorType: 'main' }, { id: 2, projectId: 10, instructorId: 59, instructorType: 'assistant' }, { id: 9, projectId: 90, instructorId: 59, instructorType: 'main' }],
    topics: [
      { id: 21, title: 'TOPIC', sub_organizationId: 1, isActive: true }, { id: 22, title: 'SECOND', sub_organizationId: 1, isActive: true },
      { id: 23, title: 'OF THE OTHER SUB-ORGANIZATION', sub_organizationId: 2, isActive: true }, { id: 29, title: 'Foreign topic', sub_organizationId: 9, isActive: true },
      { id: 28, title: 'TAKEN THERE', sub_organizationId: 9, isActive: true }
    ],
    project_topics: [{ id: 1, projectId: 10, topicId: 21 }, { id: 2, projectId: 10, topicId: 29 }, { id: 3, projectId: 11, topicId: 22 }, { id: 8, projectId: 90, topicId: 21 }, { id: 9, projectId: 90, topicId: 29 }],
    parking_lot_items: [{ id: 81, projectId: 10, title: 'Item', type: 'issue', status: 'open', priority: 'medium' }, { id: 82, projectId: 11, title: 'Item of eleven', type: 'issue', status: 'open', priority: 'medium' }, { id: 89, projectId: 90, title: 'Foreign item', type: 'issue', status: 'open', priority: 'medium' }],
    courses: [{ id: 5, title: 'Course five', sub_organizationId: 1 }, { id: 95, title: 'Foreign course', sub_organizationId: 9 }],
    modules: [{ id: 501, title: 'Module', courseId: 5 }, { id: 951, title: 'Foreign module', courseId: 95 }],
    activities: [{ id: 1, title: 'Activity', moduleId: 501, duration: 60 }, { id: 9, title: 'Foreign activity', moduleId: 951, duration: 60 }],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }, { id: 42, title: 'Second curriculum', sub_organizationId: 2 }, { id: 43, title: 'Third curriculum', sub_organizationId: 1 }, { id: 49, title: 'Foreign curriculum', sub_organizationId: 9 }, { id: 48, title: 'Foreign, not linked', sub_organizationId: 9 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }, { id: 2, curriculumId: 41, courseId: 95 }, { id: 9, curriculumId: 49, courseId: 95 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 10, curriculumId: 49 }, { id: 3, projectId: 11, curriculumId: 41 }, { id: 9, projectId: 90, curriculumId: 49 }],
    supportActivities: [{ id: 1, title: 'Welcome', curriculumId: 41 }, { id: 9, title: 'Foreign welcome', curriculumId: 49 }],
    course_checklist_items: [{ id: 71, title: 'Course item', courseId: 5, participantOnly: false }, { id: 79, title: 'Foreign course item', courseId: 95, participantOnly: false }],
    curriculum_checklist_items: [{ id: 75, title: 'Curriculum item', curriculumId: 41 }, { id: 78, title: 'Foreign curriculum item', curriculumId: 49 }],
    project_course_checklist_progress: [
      { id: 1, projectId: 10, checklistItemId: 71, completed: false }, { id: 2, projectId: 10, checklistItemId: 79, completed: false },
      { id: 3, projectId: 90, checklistItemId: 71, completed: false }, { id: 9, projectId: 90, checklistItemId: 79, completed: false }
    ],
    project_participants_course_checklist_progress: [
      { id: 1, projectId: 10, participantId: 501, checklistItemId: 71, completed: true, notes: 'own note' }, { id: 2, projectId: 11, participantId: 503, checklistItemId: 71, completed: true, notes: 'other project' },
      { id: 9, projectId: 90, participantId: 591, checklistItemId: 71, completed: true, notes: 'Foreign note' }
    ],
    groups: [{ id: 21, groupName: 'Group', projectId: 10, chipColor: '#111111' }, { id: 22, groupName: 'Group of eleven', projectId: 11, chipColor: '#111111' }, { id: 29, groupName: 'Foreign group', projectId: 90, chipColor: '#111111' }],
    group_participants: [{ id: 1, groupId: 21, participantId: 501 }, { id: 2, groupId: 21, participantId: 504 }, { id: 9, groupId: 29, participantId: 591 }],
    // Older link: a group of project 10 on an event of project 11
    event_groups: [{ id: 1, eventsId: 111, groupId: 21 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 41, isActive: true }, { id: 3, groupId: 22, curriculumId: 41, isActive: true }, { id: 2, groupId: 21, curriculumId: 49, isActive: true }, { id: 9, groupId: 29, curriculumId: 49, isActive: true }],
    events: [
      { id: 101, title: 'Event', projectId: 10, courseId: 5, timezone: 'UTC', start: new Date('2027-01-05T09:00:00'), end: new Date('2027-01-05T10:00:00') },
      { id: 102, title: 'Second event', projectId: 10, courseId: 5, timezone: 'UTC', start: new Date('2027-01-06T09:00:00'), end: new Date('2027-01-06T10:00:00') },
      { id: 111, title: 'Event of eleven', projectId: 11, courseId: 5, start: new Date(5), end: new Date(6) },
      { id: 901, title: 'Foreign event', projectId: 90, courseId: 5, timezone: 'UTC', start: new Date(7), end: new Date(8) }
    ],
    event_attendees: [{ id: 5, eventsId: 111, enrolleeId: 504, attendance_status: 'scheduled' }, { id: 1, eventsId: 101, enrolleeId: 501, attendance_status: 'present' }, { id: 2, eventsId: 101, enrolleeId: 503, attendance_status: 'scheduled' }, { id: 9, eventsId: 901, enrolleeId: 591, attendance_status: 'present' }],
    daily_training_notes: [[10, 'Notes of 10'], [11, 'Notes of 11'], [90, 'Foreign notes']].map(([projectId, sessionNotes]) => ({ id: projectId, projectId, date: DAY, sessionNotes, keyHighlights: [], challenges: [] })),
    daily_focus: [[10, 'Focus of 10'], [11, 'Focus of 11'], [90, 'Foreign focus']].map(([projectId, focus]) => ({ id: projectId, projectId, date: DAY, focus })),
    project_needs_analysis: [{ id: 9, projectId: 90, problemStatement: 'Foreign problem' }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, totalDays: 1 }, { id: 209, title: 'Foreign plan', curriculumId: 49, totalDays: 1 }],
    training_plan_days: [{ id: 1, trainingPlanId: 201, dayNumber: 1 }, { id: 9, trainingPlanId: 209, dayNumber: 1 }],
    // The own plan also names B's course, B's module and B's activity
    training_plan_modules: [
      { id: 1, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 1, courseId: 5 }, { id: 2, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 2, courseId: 95 }, { id: 3, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 3, moduleId: 951 },
      { id: 4, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 4, supportActivityId: 9 }, { id: 5, trainingPlanDayId: 1, customDuration: 60, moduleOrder: 5, supportActivityId: 1 }, { id: 9, trainingPlanDayId: 9, customDuration: 60, moduleOrder: 1, courseId: 95 }
    ]
  });
  // The one hand-written query counts people per course; the tests here do not depend on it
  store.db.$queryRaw = async () => [];
}
reset();
useAsSharedClient(() => store);

const names = [
  'instructors', 'parking-lot', '[projectId]/topics', '[projectId]/topics/[topicId]', 'available-roles', 'db-count-enrollee', 'fetch-project-settings', 'update-project-settings',
  'checklist-progress', 'checklist-participant-progress', 'daily-focus', 'daily-training-notes', 'training-report-data', 'move-participant-between-events', 'import-curriculum-schedule', 'import-agenda', 'updateProject'
];
const route = {};
for (const name of names) route[name] = (await import(new URL(`../../src/pages/api/projects/${name}.js`, import.meta.url).href)).default;

const snapshot = () => structuredClone(Object.fromEntries(Object.entries(store.tables).filter(([, rows]) => rows.length > 0)));
async function call(orgContext, name, method, query = {}, body = {}) {
  const res = makeRes();
  try {
    await route[name][method]({ method, query, body, headers: {}, cookies: { workos_user_id: orgContext.userId }, orgContext }, res);
  } catch (error) {
    if (typeof error?.statusCode !== 'number') throw error;
    res.statusCode = error.statusCode;
    res.body = { error: error.message };
  }
  res.text = JSON.stringify(res.body);
  return res;
}

// [route, method, a request of A's own [query, body], the same with ids of B's in it]
const P = { projectId: '10' };
const REQUESTS = [
  ['instructors', 'GET', [P], [[{ projectId: '90' }]]],
  ['instructors', 'POST', [P, { instructorId: 52 }], [[{ projectId: '90' }, { instructorId: 52 }], [{ projectId: '11' }, { instructorId: 59 }]]],
  ['instructors', 'PUT', [P, { instructorId: 51, instructorType: 'lead' }], [[{ projectId: '90' }, { instructorId: 59, instructorType: 'lead' }]]],
  ['instructors', 'DELETE', [P, { instructorId: 51 }], [[{ projectId: '90' }, { instructorId: 59 }]]],
  ['parking-lot', 'GET', [P], [[{ projectId: '90' }]]],
  ['parking-lot', 'POST', [P, { title: 'New' }], [[{ projectId: '90' }, { title: 'New' }], [{ projectId: '90' }, { items: [{ title: 'New' }] }]]],
  ['parking-lot', 'PUT', [{ ...P, id: '81' }, { title: 'Changed' }], [[{ projectId: '90', id: '89' }, { title: 'Changed' }], [{ ...P, id: '89' }, { title: 'Changed' }], [{ ...P, id: '82' }, { title: 'Changed' }]]],
  ['parking-lot', 'DELETE', [{ ...P, id: '81' }], [[{ projectId: '90', id: '89' }], [{ ...P, id: '89' }], [{ ...P, id: '82' }]]],
  ['[projectId]/topics', 'GET', [P], [[{ projectId: '90' }]]],
  ['[projectId]/topics', 'POST', [P, { topicId: 22 }], [[{ projectId: '90' }, { topicId: 22 }], [{ projectId: '90' }, { topicId: 28 }], [{ projectId: '11' }, { topicId: 29 }], [P, { topicId: 23 }]]],
  ['[projectId]/topics/[topicId]', 'PUT', [{ ...P, topicId: '21' }, { title: 'renamed' }], [[{ projectId: '90', topicId: '29' }, { title: 'renamed' }], [{ projectId: '90', topicId: '21' }, { title: 'renamed' }], [{ ...P, topicId: '29' }, { title: 'renamed' }], [{ ...P, topicId: '22' }, { title: 'renamed' }]]],
  ['[projectId]/topics/[topicId]', 'DELETE', [{ ...P, topicId: '21' }], [[{ projectId: '90', topicId: '29' }], [{ projectId: '90', topicId: '21' }], [{ ...P, topicId: '29' }], [{ ...P, topicId: '22' }]]],
  ['available-roles', 'GET', [P], [[{ projectId: '90' }]]],
  ['db-count-enrollee', 'POST', [{}, { projectId: 10 }], [[{}, { projectId: 90 }]]],
  ['fetch-project-settings', 'GET', [P], [[{ projectId: '90' }]]],
  ['update-project-settings', 'PUT', [{}, { projectId: 10, timezone: 'America/Toronto' }], [[{}, { projectId: 90, timezone: 'America/Toronto' }]]],
  ['checklist-progress', 'GET', [P], [[{ projectId: '90' }]]],
  ['checklist-progress', 'POST', [{}, { projectId: 10, checklistItemId: 71, completed: true }], [
    [{}, { projectId: 90, checklistItemId: 71, completed: true }], [{}, { projectId: 10, checklistItemId: 79, completed: true }],
    [{}, { projectId: 10, checklistItemId: 78, itemType: 'curriculum', completed: true }]
  ]],
  ['checklist-progress', 'PUT', [{ id: '1' }, { completed: true }], [[{ id: '2' }, { completed: true }], [{ id: '3' }, { completed: true }], [{ id: '9' }, { completed: true }]]],
  ['checklist-progress', 'DELETE', [{ id: '1' }], [[{ id: '2' }], [{ id: '3' }], [{ id: '9' }]]],
  ['checklist-participant-progress', 'GET', [{ ...P, checklistItemId: '71' }], [[{ projectId: '90', checklistItemId: '71' }], [{ ...P, checklistItemId: '79' }]]],
  ...[['daily-focus', { focus: 'New' }], ['daily-training-notes', { sessionNotes: 'New' }]].flatMap(([name, body]) => [
    [name, 'GET', [P], [[{ projectId: '90' }], [{ projectId: '90', date: '2027-01-05' }]]],
    ...[['POST', [body]], ['PUT', [body]], ['DELETE', []]].map(([method, sent]) => [name, method, [{ ...P, date: '2027-01-05' }, ...sent], [[{ projectId: '90', date: '2027-01-05' }, ...sent]]])
  ]),
  ['training-report-data', 'GET', [P], [[{ projectId: '90' }]]],
  ['move-participant-between-events', 'POST', [{}, { projectId: 10, participantId: 501, fromEventId: 101, toEventId: 102 }], [
    [{}, { projectId: 90, participantId: 591, toEventId: 901 }], [{}, { projectId: 10, participantId: 591, toEventId: 102 }], [{}, { projectId: 10, participantId: 511, toEventId: 102 }],
    [{}, { projectId: 10, participantId: 501, toEventId: 901 }], [{}, { projectId: 10, participantId: 501, toEventId: 111 }], [{}, { projectId: 10, participantId: 501, fromEventId: 901, toEventId: 102 }]
  ]],
  ['import-curriculum-schedule', 'POST', [{}, { projectId: 10 }], [[{}, { projectId: 90 }]]],
  ['import-agenda', 'POST', [{}, { projectId: 10, trainingPlanId: 201 }], [[{}, { projectId: 90, trainingPlanId: 201 }], [{}, { projectId: 10, trainingPlanId: 209 }]]],
  ['updateProject', 'PUT', [{}, { id: 10, title: 'Renamed', trainingRecipientId: 32, curriculumId: 42 }], [
    [{}, { id: 90, title: 'Renamed' }], [{}, { id: 10, title: 'Renamed', trainingRecipientId: 39 }], [{}, { id: 10, title: 'Renamed', curriculumId: 48 }], [{}, { id: 10, title: 'Renamed', trainingRecipientId: 32, curriculumId: 48, replacedCurriculumId: 41 }]
  ]]
];

test('every method of these routes is in the list', () => {
  const methods = names.flatMap((name) => ['GET', 'POST', 'PUT', 'DELETE'].filter((method) => route[name][method]).map((method) => `${method} ${name}`));
  const listed = new Set(REQUESTS.map(([name, method]) => `${method} ${name}`));
  assert.deepEqual(methods.filter((method) => !listed.has(method)), ['GET import-agenda']); // it reads no record (agendaImport.test.mjs)
});

for (const [name, method, own, foreign] of REQUESTS) {
  test(`${name} ${method}: works on the organization's own records and shows nothing of another's`, async () => {
    reset();
    const res = await call(A, name, method, ...own);
    assert.ok([200, 201].includes(res.statusCode), `${res.statusCode} ${res.text}`);
    assert.doesNotMatch(res.text, /Foreign/);
  });

  test(`${name} ${method}: records of another organization are not found, and nothing changes`, async () => {
    for (const request of foreign) {
      reset();
      const before = snapshot();
      const res = await call(A, name, method, ...request);
        assert.equal(res.statusCode, 404, `${JSON.stringify(request)} answered ${res.statusCode} ${res.text}`);
      assert.doesNotMatch(res.text, /Foreign/);
      assert.deepEqual(snapshot(), before, JSON.stringify(request));
    }
  });
}

// ---------- what each answer holds

test('a project\'s instructors: one of another organization is listed by name and email only', async () => {
  reset();
  const { body } = await call(A, 'instructors', 'GET', P);
  assert.deepEqual(body.instructors.map(({ instructor }) => [instructor.firstName, instructor.email, instructor.phone, instructor.hourlyRate, 'sub_organizationId' in instructor]), [
    ['Own', 'i@example.test', '1', 10, false], ['Visiting', 'v@example.test', null, null, false]
  ]);
  const changed = await call(A, 'instructors', 'PUT', P, { instructorId: 59, instructorType: 'lead' });
  assert.deepEqual([changed.statusCode, changed.body.projectInstructor.instructor.phone, changed.body.projectInstructor.instructorType], [200, null, 'lead']);
});

test('each list is of the project that is asked for, not of another own one', async () => {
  reset();
  store.tables.project_instructors.push({ id: 5, projectId: 11, instructorId: 52, instructorType: 'main' });
  for (const [projectId, teachers] of [['10', [51, 59]], ['11', [52]]]) {
    assert.deepEqual((await call(A, 'instructors', 'GET', { projectId })).body.instructors.map(({ instructor }) => instructor.id), teachers);
    assert.deepEqual((await call(A, 'daily-focus', 'GET', { projectId })).body.map((one) => one.focus), [`Focus of ${projectId}`]);
    assert.deepEqual([(await call(A, 'daily-training-notes', 'GET', { projectId })).body].flat().map((one) => one.sessionNotes), [`Notes of ${projectId}`]);
  }
});

test('a role that isn\'t used any more isn\'t offered', async () => {
  reset();
  store.tables.sub_organization_participant_role.push({ id: 63, title: 'Former', sub_organizationId: 1, isActive: false });
  assert.deepEqual((await call(A, 'available-roles', 'GET', P)).body.roles.map((role) => role.title), ['Lead']);
});

test('a topic is in a project once', async () => {
  reset();
  const again = await call(A, '[projectId]/topics', 'POST', P, { topicId: 21 });
  assert.deepEqual([again.statusCode, again.body.error], [400, 'Topic is already added to this project']);
  assert.equal(store.tables.project_topics.filter((row) => row.projectId === 10 && row.topicId === 21).length, 1);
});

test('a topic is saved with its own title, and not with that of another one', async () => {
  reset();
  const save = (title) => call(A, '[projectId]/topics/[topicId]', 'PUT', { ...P, topicId: '21' }, { title, color: '#111111' });
  assert.equal((await save('Topic')).statusCode, 200);
  assert.deepEqual([store.tables.topics[0].title, store.tables.topics[0].color], ['TOPIC', '#111111']);
  const taken = await save('Second');
  assert.deepEqual([taken.statusCode, taken.body.error, store.tables.topics[0].title], [400, 'A topic with this title already exists', 'TOPIC']);
});

test('an instructor is in a project once', async () => {
  reset();
  const again = await call(A, 'instructors', 'POST', P, { instructorId: 51, instructorType: 'main' });
  assert.deepEqual([again.statusCode, again.body.message], [400, 'Instructor is already assigned to this project']);
  assert.equal(store.tables.project_instructors.filter((row) => row.projectId === 10 && row.instructorId === 51).length, 1);
});

test('the checklist has two lists, a curriculum\'s and a course\'s: an item is looked for, and marked, in the one that is named', async () => {
  reset();
  const mark = (checklistItemId, itemType) => call(A, 'checklist-progress', 'POST', {}, { projectId: 10, checklistItemId, itemType, completed: true });
  const marked = () => [store.tables.project_curriculum_checklist_progress, store.tables.project_course_checklist_progress].map((rows = []) => rows.filter((row) => row.completed).map((row) => row.checklistItemId));
  for (const [id, itemType] of [[75, 'course'], [71, 'curriculum']]) assert.equal((await mark(id, itemType)).statusCode, 404);
  assert.deepEqual(marked(), [[], []]);
  for (const [id, itemType] of [[75, 'curriculum'], [71, 'course']]) assert.equal((await mark(id, itemType)).statusCode, 200);
  assert.deepEqual(marked(), [[75], [71]]);
});

test('a project\'s topics and checklist: only the organization\'s own', async () => {
  reset();
  assert.deepEqual((await call(A, '[projectId]/topics', 'GET', P)).body.map((topic) => topic.title), ['TOPIC']);
  assert.deepEqual((await call(A, 'checklist-progress', 'GET', P)).body.map((item) => item.title), ['Curriculum item', 'Course item']);
  // The screen shows the day on which each was made
  const made = [new Date('2026-12-01T10:00:00Z'), new Date('2026-12-02T10:00:00Z')];
  store.tables.curriculum_checklist_items[0].createdAt = made[0]; store.tables.course_checklist_items[0].createdAt = made[1];
  assert.deepEqual((await call(A, 'checklist-progress', 'GET', P)).body.map((item) => item.createdAt), made);
  assert.deepEqual((await call(A, 'available-roles', 'GET', P)).body.roles.map((role) => role.title), ['Lead']);
  assert.equal((await call(A, 'db-count-enrollee', 'POST', {}, { projectId: 10 })).body.count, 3);
});

test('a checklist item\'s progress by participant: a visitor without role, only this project\'s marks', async () => {
  reset();
  const { body } = await call(A, 'checklist-participant-progress', 'GET', { ...P, checklistItemId: '71' });
  assert.deepEqual(body.participants.map((person) => [person.participantId, person.role, person.trainingRecipientId, person.completed, person.notes]), [
    [501, 'Lead', 31, true, 'own note'], [503, 'Participant', null, false, null]
  ]);
  // Also when an older link gives the visitor a role of this organization
  store.tables.participants.find((row) => row.id === 'pb').roleId = 61;
  assert.deepEqual((await call(A, 'checklist-participant-progress', 'GET', { ...P, checklistItemId: '71' })).body.participants.map((person) => person.role), ['Lead', 'Participant']);
  // Who left isn't asked for it
  store.tables.project_participants.find((row) => row.id === 503).status = 'removed';
  assert.deepEqual((await call(A, 'checklist-participant-progress', 'GET', { ...P, checklistItemId: '71' })).body.participants.map((person) => person.participantId), [501]);
});

test('what is added goes to the project named', async () => {
  reset();
  await call(A, '[projectId]/topics', 'POST', P, { topicId: 22 });
  assert.deepEqual(store.tables.project_topics.filter((row) => row.topicId === 22).map((row) => row.projectId), [11, 10]);
  const added = await call(A, 'parking-lot', 'POST', P, { items: [{ title: 'One' }, { title: 'Two' }] });
  assert.deepEqual(added.body.items.map((item) => item.title).sort(), ['Item', 'One', 'Two']);
  assert.deepEqual(store.tables.parking_lot_items.filter((row) => ['One', 'Two'].includes(row.title)).map((row) => row.projectId), [10, 10]);
  await call(A, 'fetch-project-settings', 'GET', { projectId: '11' });
  assert.deepEqual(store.tables.project_settings.map((row) => row.projectId), [90, 10, 11]);
  // A title in use in another organization is free here, and nothing is said about it
  assert.equal((await call(A, '[projectId]/topics/[topicId]', 'PUT', { ...P, topicId: '21' }, { title: 'taken there' })).statusCode, 200);
});

test('settings change the project\'s own events only', async () => {
  reset();
  await call(A, 'update-project-settings', 'PUT', {}, { projectId: 10, timezone: 'America/Toronto' });
  assert.deepEqual(store.tables.events.map((event) => event.timezone ?? null), ['America/Toronto', 'America/Toronto', null, 'UTC']);
  assert.deepEqual(store.tables.project_settings.map((row) => row.timezone), ['Europe/Paris', 'America/Toronto']);
});

test('the schedule import creates events for the organization\'s own courses only', async () => {
  reset();
  const before = store.tables.events.length;
  await call(A, 'import-curriculum-schedule', 'POST', {}, { projectId: 10 });
  const made = store.tables.events.slice(before);
  assert.ok(made.length > 0);
  assert.deepEqual([...new Set(made.map((event) => event.courseId ?? null))].sort(), [5, null]);
  assert.doesNotMatch(JSON.stringify(made), /Foreign/);
  assert.deepEqual([...new Set(made.filter((event) => event.courseId).map((event) => event.extendedProps.groupId))], [21]);
  // A curriculum of another organization, linked to the group, is not used even for an own course
  reset();
  store.tables.curriculum_courses = [{ id: 1, curriculumId: 49, courseId: 5 }];
  const { body } = await call(A, 'import-curriculum-schedule', 'POST', {}, { projectId: 10 });
  assert.doesNotMatch(JSON.stringify([body, store.tables.events.slice(before)]), /Foreign/);
  assert.equal(store.tables.events.slice(before).filter((event) => event.courseId === 5).length, 0);
});

test('the agenda import: own plan items only', async () => {
  reset();
  const before = store.tables.events.length;
  const { body, text } = await call(A, 'import-agenda', 'POST', {}, { projectId: 10, trainingPlanId: 201 });
  assert.equal(body.status, 'completed', text);
  const made = store.tables.events.slice(before);
  assert.ok(made.length >= 2, `${made.length} events ${text}`);
  assert.doesNotMatch(JSON.stringify([made, body]), /Foreign/);
  assert.deepEqual([...new Set(made.map((event) => event.courseId ?? null))].filter(Boolean), [5]);
  assert.deepEqual([...new Set(made.map((event) => event.projectId))], [10]);
});

// ---------- updating a project

const curriculumsOf = (projectId) => store.tables.project_curriculums.filter((row) => row.projectId === projectId).map((row) => row.curriculumId);
const recipientsOf = (projectId) => store.tables.project_participants.filter((row) => row.projectId === projectId).map((row) => row.trainingRecipientId ?? null);
// Project 10 with two own curriculums (41, 43) and an older link to another organization's (49)
function resetWithSeveralCurriculums() {
  reset();
  store.tables.project_curriculums.push({ id: 4, projectId: 10, curriculumId: 43 });
}

test('an edit that does not name a curriculum changes no link', async () => {
  resetWithSeveralCurriculums();
  const { body } = await call(A, 'updateProject', 'PUT', {}, { id: 10, title: 'Renamed' });
  assert.deepEqual([curriculumsOf(10), body.project.title], [[41, 49, 43], 'Renamed']);
});

test('a form from before, which always sends the curriculum it shows, removes no other', async () => {
  for (const curriculumId of [41, '43', 49, null, '']) {
    resetWithSeveralCurriculums();
    assert.equal((await call(A, 'updateProject', 'PUT', {}, { id: 10, title: 'Renamed', curriculumId })).statusCode, 200);
    assert.deepEqual(curriculumsOf(10), [41, 49, 43], `sent ${JSON.stringify(curriculumId)}`);
  }
  resetWithSeveralCurriculums();
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: 42 });
  assert.deepEqual(curriculumsOf(10), [41, 49, 43, 42]);
});

test('changing the curriculum replaces the one that was shown, and only that one', async () => {
  resetWithSeveralCurriculums();
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: 42, replacedCurriculumId: 41 });
  assert.deepEqual(curriculumsOf(10), [49, 43, 42]);
  assert.deepEqual(curriculumsOf(11), [41]);
  // To one the project already has; to none; and naming the same one twice
  resetWithSeveralCurriculums();
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: 43, replacedCurriculumId: 41 });
  assert.deepEqual(curriculumsOf(10), [49, 43]);
  resetWithSeveralCurriculums();
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: null, replacedCurriculumId: 41 });
  assert.deepEqual(curriculumsOf(10), [49, 43]);
  resetWithSeveralCurriculums();
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: 41, replacedCurriculumId: 41 });
  assert.deepEqual(curriculumsOf(10), [41, 49, 43]);
  // An older link to another organization's curriculum is not removed this way, nor one no change was asked for
  await call(A, 'updateProject', 'PUT', {}, { id: 10, curriculumId: 42, replacedCurriculumId: 49 });
  await call(A, 'updateProject', 'PUT', {}, { id: 10, replacedCurriculumId: 41 });
  assert.deepEqual(curriculumsOf(10), [41, 49, 43, 42]);
});

test('a training recipient that did not change is left alone, whoever it belongs to', async () => {
  reset();
  store.tables.project_participants.find((row) => row.id === 501).trainingRecipientId = 32;
  await call(A, 'updateProject', 'PUT', {}, { id: 10, title: 'Renamed', trainingRecipientId: '31' });
  assert.deepEqual(recipientsOf(10), [32, null, null]);
  // An older project whose recipient is another organization's can still be saved, and it is not shown
  const project = store.tables.projects.find((row) => row.id === 10);
  project.trainingRecipientId = 39;
  const res = await call(A, 'updateProject', 'PUT', {}, { id: 10, title: 'Again', trainingRecipientId: 39 });
  assert.deepEqual([res.statusCode, res.body.project.title, res.body.project.training_recipient, project.trainingRecipientId], [200, 'Again', null, 39]);
});

test('a new training recipient applies to the project and its enrolments, and can be cleared', async () => {
  reset();
  const project = store.tables.projects.find((row) => row.id === 10);
  await call(A, 'updateProject', 'PUT', {}, { id: 10, trainingRecipientId: '32' });
  assert.deepEqual([project.trainingRecipientId, recipientsOf(10), recipientsOf(11), recipientsOf(90)], [32, [32, 32, 32], [null], [null]]);
  await call(A, 'updateProject', 'PUT', {}, { id: 10, trainingRecipientId: null });
  assert.deepEqual([project.trainingRecipientId, recipientsOf(10)], [null, [32, 32, 32]]);
});

test('an update is saved whole or not at all', async () => {
  resetWithSeveralCurriculums();
  const before = snapshot();
  store.db.projects.update = async () => { throw new Error('the database stopped'); };
  await assert.rejects(call(A, 'updateProject', 'PUT', {}, { id: 10, title: 'Renamed', trainingRecipientId: 32, curriculumId: 42, replacedCurriculumId: 41 }), /the database stopped/);
  assert.deepEqual(snapshot(), before);
  // Nor does a field reach other records through the update
  resetWithSeveralCurriculums();
  assert.equal((await call(A, 'updateProject', 'PUT', {}, { id: 10, title: { set: 'x' } })).statusCode, 400);
});

test('moving a participant: off the one event, onto the other', async () => {
  reset();
  const { body } = await call(A, 'move-participant-between-events', 'POST', {}, { projectId: '10', participantId: '503', fromEventId: '101', toEventId: '102' });
  assert.deepEqual(store.tables.event_attendees.filter((row) => row.enrolleeId === 503).map((row) => row.eventsId), [102]);
  assert.deepEqual([body.data.participantId, body.data.fromEventId, body.data.toEventId, body.message], [503, 101, 102, 'Participant moved from "Event" to "Second event"']);
  // Again onto the same event: no second attendance
  await call(A, 'move-participant-between-events', 'POST', {}, { projectId: 10, participantId: 503, toEventId: 102 });
  assert.equal(store.tables.event_attendees.filter((row) => row.enrolleeId === 503).length, 1);
});

test('the other organization still works with its own', async () => {
  reset();
  assert.equal((await call(B, 'instructors', 'GET', { projectId: '90' })).body.instructors[0].instructor.phone, 'Foreign phone');
  assert.equal((await call(B, 'parking-lot', 'GET', { projectId: '90' })).body.length, 1);
});
