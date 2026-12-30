// Run with: node --test tests/unit/eventGroupRoutes.test.mjs
// Calls the event, group and participant route handlers with an in-memory database that
// follows the schema. Organization A has sub-organizations 1 and 2, organization B has 9.
// Everything of B's carries the word "Foreign", so an answer to A must never contain it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

// The attendance route asks the sign-in provider for the signed-in user. Answered here: no
// test reaches the network.
process.env.WORKOS_API_KEY ||= 'sk_test_placeholder';
globalThis.fetch = async (url) => {
  const id = String(url).split('/').pop();
  return new Response(JSON.stringify({ object: 'user', id, email: `${id}@example.test` }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a' };
const B = { subOrganizationIds: [9], userId: 'user_b', organizationId: 'org-b' };

let store;
function reset() {
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In', name: 'signed.in', email: 'a@example.test' }],
    training_recipients: [{ id: 31, name: 'Recipient', sub_organizationId: 1 }, { id: 32, name: 'Second recipient', sub_organizationId: 1 }, { id: 39, name: 'Foreign recipient', sub_organizationId: 9 }],
    sub_organization_participant_role: [{ id: 61, title: 'Lead', sub_organizationId: 1 }, { id: 69, title: 'Foreign role', sub_organizationId: 9 }],
    participants: [
      { id: 'pa', firstName: 'Own', lastName: 'Person', email: 'own@example.test', sub_organization: 1, roleId: 61, trainingRecipientId: 31, derpartement: 'Sales', middleName: 'M' },
      { id: 'pa2', firstName: 'Second', lastName: 'Person', email: 'second@example.test', sub_organization: 2, roleId: 61, trainingRecipientId: 32, derpartement: 'Service' },
      { id: 'pb', firstName: 'Visiting', lastName: 'Person', email: 'visiting@example.test', sub_organization: 9, roleId: 69, trainingRecipientId: 39, derpartement: 'Foreign department', middleName: 'Foreign middle' }
    ],
    // 10 and 11 are A's, 90 is B's. The visiting person is enrolled in A's project 10 too.
    projects: [
      { id: 10, title: 'Project ten', sub_organizationId: 1, trainingRecipientId: 31 },
      { id: 11, title: 'Project eleven', sub_organizationId: 2, trainingRecipientId: 31 },
      { id: 90, title: 'Foreign project', sub_organizationId: 9, trainingRecipientId: 39 }
    ],
    project_participants: [
      { id: 501, projectId: 10, participantId: 'pa', status: 'active' },
      { id: 502, projectId: 11, participantId: 'pa', status: 'active' },
      { id: 503, projectId: 10, participantId: 'pb', status: 'active' },
      { id: 504, projectId: 10, participantId: 'pa2', status: 'active' },
      { id: 591, projectId: 90, participantId: 'pb', status: 'active' }
    ],
    courses: [{ id: 5, title: 'Course five', sub_organizationId: 1 }, { id: 6, title: 'Course six', sub_organizationId: 2 }, { id: 95, title: 'Foreign course', summary: 'Foreign summary', authorName: 'Foreign author', sub_organizationId: 9 }],
    modules: [{ id: 51, title: 'Module 51', courseId: 5 }, { id: 61, title: 'Module 61', courseId: 6 }, { id: 951, title: 'Foreign module', courseId: 95 }],
    activities: [{ id: 511, title: 'Activity', moduleId: 51 }, { id: 512, title: 'Activity', moduleId: 51 }, { id: 611, title: 'Activity', moduleId: 61 }, { id: 9511, title: 'Foreign activity', moduleId: 951 }],
    // 102 is an older event of A's that still names B's course
    events: [
      { id: 101, title: 'Event', projectId: 10, courseId: 5, start: new Date(1), end: new Date(2) },
      { id: 102, title: 'Older event', projectId: 10, courseId: 95, start: new Date(3), end: new Date(4) },
      { id: 103, title: 'Not attended by the first person', projectId: 10, courseId: 6, start: new Date(4), end: new Date(5) },
      { id: 111, title: 'Event in eleven', projectId: 11, courseId: 6, start: new Date(5), end: new Date(6) },
      { id: 901, title: 'Foreign event', projectId: 90, courseId: 95, start: new Date(7), end: new Date(8) }
    ],
    event_attendees: [
      { id: 1, eventsId: 101, enrolleeId: 501, attendance_status: 'present' },
      { id: 2, eventsId: 101, enrolleeId: 503, attendance_status: 'scheduled' },
      { id: 3, eventsId: 102, enrolleeId: 501, attendance_status: 'scheduled' },
      { id: 4, eventsId: 111, enrolleeId: 502, attendance_status: 'scheduled' },
      { id: 5, eventsId: 103, enrolleeId: 504, attendance_status: 'scheduled' },
      // Older data: an enrolment of project 10 on an event of project 11
      { id: 6, eventsId: 111, enrolleeId: 501, attendance_status: 'scheduled' },
      { id: 9, eventsId: 901, enrolleeId: 591, attendance_status: 'scheduled' }
    ],
    event_module_progress: [{ id: 1, eventId: 102, moduleId: 951, completed: true }, { id: 9, eventId: 901, moduleId: 951, completed: true }],
    event_activity_progress: [{ id: 1, eventId: 102, activityId: 9511, completed: true }, { id: 9, eventId: 901, activityId: 9511, completed: true }],
    // On B's course; of somebody else; and of the visitor in B's own project
    courses_enrollee_progress: [{ id: 1, courseId: 95, enrolleeId: 501 }, { id: 2, courseId: 6, enrolleeId: 504 }, { id: 9, courseId: 6, enrolleeId: 591, completed: true }],
    course_checklist_items: [
      { id: 71, title: 'Item of five', courseId: 5, participantOnly: true },
      { id: 72, title: 'Item of six', courseId: 6, participantOnly: true },
      { id: 79, title: 'Foreign item', courseId: 95, participantOnly: true }
    ],
    project_participants_course_checklist_progress: [
      { id: 1, projectId: 11, participantId: 502, checklistItemId: 72, completed: true },
      // Somebody else's mark on the same item, and an older mark under the wrong project
      { id: 2, projectId: 10, participantId: 504, checklistItemId: 71, completed: true },
      { id: 10, projectId: 11, participantId: 501, checklistItemId: 71, completed: true }
    ],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }, { id: 42, title: 'Not in the project', sub_organizationId: 1 }, { id: 49, title: 'Foreign curriculum', sub_organizationId: 9 }],
    // Older links: B's curriculum on A's project and group, B's course in A's curriculum
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 10, curriculumId: 49 }, { id: 9, projectId: 90, curriculumId: 49 }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }, { id: 2, curriculumId: 41, courseId: 95 }, { id: 9, curriculumId: 49, courseId: 95 }],
    groups: [{ id: 21, groupName: 'Group', projectId: 10 }, { id: 22, groupName: 'Group in eleven', projectId: 11 }, { id: 29, groupName: 'Foreign group', projectId: 90 }],
    group_participants: [{ id: 1, groupId: 21, participantId: 501 }, { id: 9, groupId: 29, participantId: 591 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 49 }, { id: 9, groupId: 29, curriculumId: 49 }]
  });
}
reset();
useAsSharedClient(() => store);

const load = async (path) => (await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url).href)).default;
const route = {};
for (const path of [
  'events/[eventId]/index', 'events/get-progress', 'events/save-module-progress', 'events/reset-module-progress', 'events/sync-course-progress', 'events/fetchBySubOrganization',
  'groups/assign-curriculum', 'groups/remove-curriculum', 'groups/fetch-group-curriculums', 'groups/fetch-available-curriculums', 'groups/calculate-progress', 'groups/clear-progress-cache',
  'participants/checklist-items', 'participants/learning-activities', 'training-recipients/fetch-participants', 'projects/updateAttendanceStatus',
  'courses/[courseId]/audit-history'
]) route[path] = await load(path);

// Every row of every table, to tell that a request changed nothing
const snapshot = () => structuredClone(Object.fromEntries(Object.entries(store.tables).filter(([, rows]) => rows.length > 0)));

async function call(orgContext, path, method, values) {
  const res = makeRes();
  const req = { method, query: {}, body: {}, headers: {}, cookies: { workos_user_id: orgContext.userId }, orgContext };
  Object.assign(method === 'GET' ? req.query : req.body, values);
  try {
    await route[path][method](req, res);
  } catch (error) {
    if (typeof error?.statusCode !== 'number') throw error;
    res.statusCode = error.statusCode;
    res.body = { error: error.message };
  }
  res.text = JSON.stringify(res.body);
  return res;
}

// Each route with a request of A's own, and the same with ids of B's in it
const REQUESTS = [
  ['events/[eventId]/index', 'GET', { eventId: '101' }, [{ eventId: '901' }]],
  ['events/get-progress', 'GET', { eventId: '101' }, [{ eventId: '901' }]],
  ['events/save-module-progress', 'POST', { eventId: 101, moduleId: 51, activities: [511] }, [{ eventId: 901, moduleId: 951 }, { eventId: 101, moduleId: 951 }, { eventId: 102, moduleId: 951 }, { eventId: 101, moduleId: 61 }]],
  ['events/reset-module-progress', 'POST', { eventId: 101, moduleId: 51 }, [{ eventId: 901, moduleId: 951 }, { eventId: 102, moduleId: 951 }]],
  ['events/sync-course-progress', 'POST', { eventId: 101 }, [{ eventId: 901 }, { eventId: 102 }]],
  ['events/fetchBySubOrganization', 'GET', { sub_organizationId: '1' }, [{ sub_organizationId: '9' }, { sub_organizationId: 'x' }]],
  ['groups/assign-curriculum', 'POST', { groupId: 21, curriculumId: 41 }, [{ groupId: 29, curriculumId: 41 }, { groupId: 21, curriculumId: 49 }, { groupId: 21, curriculumId: 42 }, { groupId: 22, curriculumId: 41 }]],
  ['groups/remove-curriculum', 'DELETE', null, [{ groupId: 29, curriculumId: 49 }, { groupId: 21, curriculumId: 49 }]],
  ['groups/fetch-group-curriculums', 'GET', { groupId: '21' }, [{ groupId: '29' }]],
  ['groups/fetch-available-curriculums', 'GET', { groupId: '21' }, [{ groupId: '29' }]],
  ['groups/calculate-progress', 'POST', { groupId: 21, projectId: 10 }, [{ groupId: 29, projectId: 90 }, { groupId: 21, projectId: 90 }, { groupId: 21, projectId: 11 }]],
  ['groups/clear-progress-cache', 'POST', { projectId: 10 }, [{ projectId: 90 }]],
  ['participants/checklist-items', 'GET', { participantId: 'pa', projectId: '10' }, [{ participantId: 'pb', projectId: '90' }, { participantId: 'pa', projectId: '90' }, { participantId: 'pa', projectId: 'x' }]],
  ['participants/checklist-items', 'PUT', { participantId: 'pa', projectId: 10, checklistItemId: 71, completed: true }, [
    { participantId: 591, checklistItemId: 79, completed: true }, { participantId: 'pa', checklistItemId: 79, completed: true },
    { participantId: 591, checklistItemId: 71, completed: true }, { participantId: 'pa', projectId: 90, checklistItemId: 71, completed: true }, { participantId: 501, projectId: 11, checklistItemId: 71, completed: true }
  ]],
  ['participants/learning-activities', 'GET', { participantId: 'pa', projectId: '10' }, [{ participantId: 'pb', projectId: '90' }, { participantId: 'pa', projectId: '90' }]],
  ['training-recipients/fetch-participants', 'GET', { trainingRecipientId: '31', projectId: '10' }, [{ trainingRecipientId: '39' }, { trainingRecipientId: '31', projectId: '90' }]],
  ['projects/updateAttendanceStatus', 'POST', { eventId: 101, participantId: 501, attendance_status: 'late' }, [{ eventId: 901, participantId: 591, attendance_status: 'late' }, { eventId: 101, participantId: 591, attendance_status: 'late' }]]
];

for (const [path, method, own, foreign] of REQUESTS) {
  if (own) {
    test(`${path} ${method}: works on the organization's own records and shows nothing of another's`, async () => {
      reset();
      const res = await call(A, path, method, own);
      assert.ok([200, 201].includes(res.statusCode), `${res.statusCode} ${res.text}`);
      assert.doesNotMatch(res.text, /Foreign/);
    });
  }
  test(`${path} ${method}: records of another organization are not found, and nothing is written`, async () => {
    for (const values of foreign) {
      reset();
      const before = snapshot();
      const res = await call(A, path, method, values);
      assert.ok([400, 404].includes(res.statusCode), `${JSON.stringify(values)} answered ${res.statusCode} ${res.text}`);
      assert.doesNotMatch(res.text, /Foreign/);
      assert.deepEqual(snapshot(), before, JSON.stringify(values));
    }
  });
}

// ---------- what each answer holds

test('an event: a course of another organization and a visitor\'s role are left out', async () => {
  reset();
  const { body: { event } } = await call(A, 'events/[eventId]/index', 'GET', { eventId: '101' });
  assert.deepEqual([event.course.title, 'sub_organizationId' in event.course], ['Course five', false]);
  const people = event.event_attendees.map(({ enrollee: { participant } }) => [participant.id, participant.role?.title ?? null, 'sub_organization' in participant]);
  assert.deepEqual(people, [['pa', 'Lead', false], ['pb', null, false]]);
  const older = await call(A, 'events/[eventId]/index', 'GET', { eventId: '102' });
  assert.deepEqual([older.statusCode, older.body.event.course], [200, null]);
  assert.equal((await call(B, 'events/[eventId]/index', 'GET', { eventId: '901' })).body.event.course.title, 'Foreign course');
});

test('the events of a sub-organization: only its own, without another organization\'s course', async () => {
  reset();
  const { body } = await call(A, 'events/fetchBySubOrganization', 'GET', { sub_organizationId: '1' });
  assert.deepEqual(body.events.map((event) => [event.id, event.extendedProps.course]), [
    [101, { id: 5, title: 'Course five', summary: null }],
    [102, null],
    [103, { id: 6, title: 'Course six', summary: null }],
    [111, { id: 6, title: 'Course six', summary: null }]
  ]);
  // A project of B's that names A's recipient is not A's to list
  store.tables.projects.push({ id: 91, title: 'Foreign project two', sub_organizationId: 9, trainingRecipientId: 31 });
  store.tables.events.push({ id: 902, title: 'Foreign event two', projectId: 91, start: new Date(9), end: new Date(10) });
  assert.deepEqual((await call(A, 'events/fetchBySubOrganization', 'GET', { sub_organizationId: '1' })).body.events.map((event) => event.id), [101, 102, 103, 111]);
});

test('an event\'s progress: only modules and activities of the organization\'s own courses', async () => {
  reset();
  const older = await call(A, 'events/get-progress', 'GET', { eventId: '102' });
  assert.deepEqual([older.statusCode, older.body.data.totalModules, older.body.data.totalActivities], [200, 0, 0]);
  assert.doesNotMatch(older.text, /Foreign/);
  assert.equal((await call(B, 'events/get-progress', 'GET', { eventId: '901' })).body.data.totalModules, 1);
});

test('saving a module\'s progress marks that module and its own activities, nothing else', async () => {
  reset();
  await call(A, 'events/save-module-progress', 'POST', { eventId: 101, moduleId: 51, activities: [511, 611, 9511] });
  assert.deepEqual(store.tables.event_activity_progress.filter((row) => row.eventId === 101).map((row) => row.activityId), [511]);
  assert.deepEqual(store.tables.event_module_progress.filter((row) => row.eventId === 101).map((row) => row.moduleId), [51]);
  assert.deepEqual(store.tables.course_audit_logs.map((row) => [row.courseId, row.changedBy, row.changedByName]), [[5, 'user_a', 'Signed In']]);
});

test('ticks arrive under the name the agenda sends, and come back with the event\'s progress', async () => {
  for (const list of ['activityIds', 'activities']) {
    reset();
    await call(A, 'events/save-module-progress', 'POST', { eventId: 101, moduleId: 51, [list]: [511, 512], completed: true });
    const { body } = await call(A, 'events/get-progress', 'GET', { eventId: '101' });
    assert.deepEqual([body.data.completedModules, body.data.completedActivities], [1, 2], list);
  }
});

test('the course history page gets the name, not the account id', async () => {
  reset();
  await call(A, 'events/save-module-progress', 'POST', { eventId: 101, moduleId: 51 });
  assert.equal(store.tables.course_audit_logs[0].changedBy, 'user_a');
  const { statusCode, body, text } = await call(A, 'courses/[courseId]/audit-history', 'GET', { courseId: '5' });
  assert.deepEqual([statusCode, body.history.map((entry) => [entry.actionType, entry.changedByName])], [200, [['delivery_started', 'Signed In']]]);
  assert.doesNotMatch(text, /user_a|changedBy"/);
  assert.equal((await call(A, 'courses/[courseId]/audit-history', 'GET', { courseId: '95' })).statusCode, 404);
});

test('the course history names the signed-in person, not a name in the request', async () => {
  const named = async (values = {}) => {
    await call(A, 'events/save-module-progress', 'POST', { eventId: 101, moduleId: 51, markedByName: 'Somebody Else', ...values });
    return store.tables.course_audit_logs[0].changedByName;
  };
  reset();
  assert.equal(await named(), 'Signed In');
  reset();
  Object.assign(store.tables.user[0], { firstName: null, lastName: null });
  assert.equal(await named(), 'signed.in');
  // An account without a name: a neutral word. Never an email address, also not one kept as
  // the name, and never the course's author, who did not do this.
  for (const name of [null, '', 'a@example.test', 'WorkOS User']) {
    reset();
    store.tables.courses[0].authorName = 'The Author';
    Object.assign(store.tables.user[0], { firstName: null, lastName: null, name });
    assert.equal(await named(), 'Author', `account named ${JSON.stringify(name)}`);
  }
  reset();
  store.tables.user = [];
  assert.equal(await named(), 'Author');
});

test('a group\'s curriculums: another organization\'s curriculum or course is not listed', async () => {
  reset();
  store.tables.group_curriculums.push({ id: 2, groupId: 21, curriculumId: 41, isActive: true });
  store.tables.group_curriculums[0].isActive = true;
  const { body } = await call(A, 'groups/fetch-group-curriculums', 'GET', { groupId: '21' });
  assert.deepEqual(body.curriculums.map(({ curriculum }) => [curriculum.id, curriculum.courses.map((course) => course.id)]), [[41, [5]]]);
});

test('what can be attached to a group: only the project\'s curriculums of the organization, and only those can be', async () => {
  reset();
  assert.deepEqual((await call(A, 'groups/fetch-available-curriculums', 'GET', { groupId: '21' })).body.availableCurriculums.map((curriculum) => curriculum.id), [41]);
  const assigned = await call(A, 'groups/assign-curriculum', 'POST', { groupId: 21, curriculumId: 41, assignedBy: 'Somebody Else' });
  assert.doesNotMatch(assigned.text, /user_a|assignedBy|createdBy|updatedBy/);
  assert.doesNotMatch((await call(A, 'groups/fetch-group-curriculums', 'GET', { groupId: '21' })).text, /user_a|assignedBy/);
  assert.equal(store.tables.group_curriculums.at(-1).assignedBy, 'user_a');
  assert.deepEqual(store.tables.group_curriculums.filter((row) => row.groupId === 21).map((row) => row.curriculumId), [49, 41]);
  assert.equal((await call(A, 'groups/remove-curriculum', 'DELETE', { groupId: 21, curriculumId: 41 })).statusCode, 200);
  assert.deepEqual(store.tables.group_curriculums.filter((row) => row.groupId === 21).map((row) => row.curriculumId), [49]);
});

test('a group\'s progress that is already cached is still not given to another organization', async () => {
  reset();
  assert.equal((await call(B, 'groups/calculate-progress', 'POST', { groupId: 29, projectId: 90 })).statusCode, 200);
  assert.equal((await call(A, 'groups/calculate-progress', 'POST', { groupId: 29, projectId: 90 })).statusCode, 404);
});

test('a checklist is the one of the project named', async () => {
  reset();
  const titles = async (values) => (await call(A, 'participants/checklist-items', 'GET', { participantId: 'pa', ...values })).body.flatMap((course) => course.items.map((item) => [item.title, item.completed]));
  assert.deepEqual(await titles({ projectId: '10' }), [['Item of five', false]]);
  assert.deepEqual(await titles({ projectId: '11' }), [['Item of six', true]]);
  // No project named: all of the person's projects in the organization
  assert.deepEqual(await titles({}), [['Item of five', false], ['Item of six', true]]);
  // The visitor, enrolled in both organizations: A sees A's project only
  assert.deepEqual((await call(A, 'participants/checklist-items', 'GET', { participantId: 'pb' })).body.map((course) => course.courseTitle), ['Course five']);
});

test('a checklist mark goes to the enrolment in the project named', async () => {
  const marks = () => store.tables.project_participants_course_checklist_progress.filter((row) => row.id > 10).map((row) => [row.projectId, row.participantId, row.completed]);
  reset();
  await call(A, 'participants/checklist-items', 'PUT', { participantId: 'pa', projectId: 11, checklistItemId: 71, completed: true });
  assert.deepEqual(marks(), [[11, 502, true]]);
  reset();
  await call(A, 'participants/checklist-items', 'PUT', { participantId: 501, checklistItemId: 71, completed: true });
  assert.deepEqual(marks(), [[10, 501, true]]);
  // A person can be in several projects: without one named, the tick is refused, not guessed
  reset();
  assert.equal((await call(A, 'participants/checklist-items', 'PUT', { participantId: 'pa', checklistItemId: 71, completed: true })).statusCode, 400);
  assert.deepEqual(marks(), []);
});

test('learning activities: only courses of the organization', async () => {
  reset();
  const { text, body } = await call(A, 'participants/learning-activities', 'GET', { participantId: 'pa', projectId: '10' });
  assert.match(text, /Course five/);
  assert.ok(body.activities.length > 0);
  // The visitor's progress in B's own project is not A's to see
  const visitor = await call(A, 'participants/learning-activities', 'GET', { participantId: 'pb', projectId: '10' });
  assert.equal(visitor.statusCode, 200, visitor.text);
  assert.doesNotMatch(visitor.text, /Course six|Foreign/);
});

test('a recipient\'s participants: a visitor is listed by name and email only', async () => {
  reset();
  const { body } = await call(A, 'training-recipients/fetch-participants', 'GET', { trainingRecipientId: '31', projectId: '10' });
  const byId = Object.fromEntries(body.participants.map((person) => [person.id, person]));
  assert.deepEqual([byId.pa.department, byId.pa.role, byId.pa.middleName, byId.pa.isEnrolled], ['Sales', 'Lead', 'M', true]);
  assert.deepEqual([byId.pa2.department, byId.pa2.trainingRecipientName, byId.pa2.fromOtherTR], ['Service', 'Second recipient', true]);
  assert.deepEqual(byId.pb, {
    id: 'pb', firstName: 'Visiting', middleName: null, lastName: 'Person', email: 'visiting@example.test', status: byId.pb.status,
    department: null, role: 'Participant', roleId: null, isEnrolled: true, fromOtherTR: true, trainingRecipientName: null
  });
});

test('attendance is changed for the attendee of that event only', async () => {
  reset();
  await call(A, 'projects/updateAttendanceStatus', 'POST', { eventId: 101, participantId: 501, attendance_status: 'absent' });
  assert.deepEqual(store.tables.event_attendees.map((row) => row.attendance_status), ['absent', ...Array(store.tables.event_attendees.length - 1).fill('scheduled')]);
});
