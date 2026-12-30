// Run with: node --test tests/unit/projectAnswers.test.mjs
// The answers about a project (its events, agenda, settings and lists), on a database where older
// links lead from organization A's project to records of organization B.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { projectAnswer, FREE_FORM_FIELDS, PERSON_FIELDS_NEVER_SENT } from '../../src/lib/projects/projectAnswer.js';

register('../helpers/routeLoader.mjs', import.meta.url);
const { Prisma } = createRequire(import.meta.url)('@prisma/client');

const A = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const B = { subOrganizationIds: [9], userId: 'user_b', organizationId: 'org-b', isAdmin: true, permissions: [] };

// Everything of B is called "Foreign ...", except the visitors' names and email addresses.
const own = { sub_organizationId: 1 };
const foreign = { sub_organizationId: 9 };
let store;
function reset() {
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'A', lastName: 'A', name: 'Person A', email: 'a@example.test' }, { id: 'u-b', workos_user_id: 'user_b', firstName: 'B', lastName: 'B', name: 'Person B', email: 'b@example.test' }],
    organizations: [{ id: 'org-a', title: 'Org' }, { id: 'org-b', title: 'Foreign org' }],
    sub_organizations: [{ id: 1, title: 'Sub', organizationId: 'org-a' }, { id: 9, title: 'Foreign sub', organizationId: 'org-b' }],
    training_recipients: [{ id: 31, name: 'Recipient', ...own }, { id: 39, name: 'Foreign recipient', ...foreign }],
    sub_organization_participant_role: [{ id: 61, title: 'Lead', isActive: true, ...own }, { id: 69, title: 'Foreign role', isActive: true, ...foreign }],
    participants: [
      { id: 'pa', firstName: 'Own', lastName: 'Person', email: 'own@example.test', sub_organization: 1, roleId: 61, trainingRecipientId: 31, notes: 'Own note', tag: 'own tag', credentials: { login: 'stored-login' }, profilePrefs: { theme: 'stored-preference' } },
      { id: 'pb', firstName: 'Visiting', lastName: 'Person', email: 'visitor@example.test', sub_organization: 9, roleId: 69, trainingRecipientId: 39, notes: 'Foreign note', tag: 'Foreign tag', credentials: { login: 'stored-login' }, profilePrefs: { theme: 'stored-preference' } }
    ],
    instructors: [
      { id: 51, firstName: 'Own', lastName: 'Instructor', email: 'i@example.test', phone: '555', bio: 'Own bio', status: 'active', ...own },
      { id: 59, firstName: 'Visiting', lastName: 'Instructor', email: 'v@example.test', phone: 'Foreign phone', bio: 'Foreign bio', status: 'active', ...foreign }
    ],
    projects: [{ id: 10, title: 'Project ten', trainingRecipientId: 31, ...own }, { id: 90, title: 'Foreign project', trainingRecipientId: 39, ...foreign }],
    project_instructors: [{ id: 1, projectId: 10, instructorId: 51 }, { id: 2, projectId: 10, instructorId: 59 }, { id: 9, projectId: 90, instructorId: 59 }],
    project_participants: [{ id: 501, projectId: 10, participantId: 'pa', status: 'active' }, { id: 503, projectId: 10, participantId: 'pb', status: 'active' }, { id: 591, projectId: 90, participantId: 'pb', status: 'active' }],
    courses: [{ id: 5, title: 'Course five', ...own }, { id: 95, title: 'Foreign course', ...foreign }],
    modules: [{ id: 51, title: 'Module', courseId: 5, moduleOrder: 1 }, { id: 951, title: 'Foreign module', courseId: 95, moduleOrder: 1 }],
    activities: [{ id: 1, title: 'Activity', moduleId: 51, ActivityOrder: 1 }, { id: 9, title: 'Foreign activity', moduleId: 951, ActivityOrder: 1 }],
    course_participant_roles: [{ id: 1, courseId: 5, roleId: 61 }, { id: 2, courseId: 5, roleId: 69 }],
    courses_enrollee_progress: [{ id: 1, courseId: 5, enrolleeId: 501, completed: false }, { id: 2, courseId: 5, enrolleeId: 503, completed: false }, { id: 3, courseId: 5, enrolleeId: 591, completed: false }],
    curriculums: [{ id: 41, title: 'Curriculum', ...own }, { id: 49, title: 'Foreign curriculum', ...foreign }],
    curriculum_courses: [{ id: 1, curriculumId: 41, courseId: 5 }, { id: 2, curriculumId: 41, courseId: 95 }, { id: 9, curriculumId: 49, courseId: 95 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }, { id: 2, projectId: 10, curriculumId: 49 }, { id: 9, projectId: 90, curriculumId: 49 }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, projectId: 10 }, { id: 208, title: 'Foreign plan', curriculumId: 49, projectId: 10 }],
    supportActivities: [{ id: 1, title: 'Welcome', curriculumId: 41 }, { id: 9, title: 'Foreign welcome', curriculumId: 49 }],
    topics: [{ id: 21, title: 'TOPIC', isActive: true, ...own }, { id: 29, title: 'Foreign topic', isActive: true, ...foreign }],
    project_topics: [{ id: 1, projectId: 10, topicId: 21 }, { id: 2, projectId: 10, topicId: 29 }],
    rooms: [{ id: 301, name: 'Room', trainingRecipientId: 31, isActive: true }, { id: 309, name: 'Foreign room', trainingRecipientId: 39, isActive: true }],
    groups: [{ id: 21, groupName: 'Group', projectId: 10 }, { id: 29, groupName: 'Foreign group', projectId: 90 }],
    group_participants: [{ id: 1, groupId: 21, participantId: 501 }, { id: 2, groupId: 21, participantId: 503 }, { id: 9, groupId: 29, participantId: 591 }],
    group_curriculums: [{ id: 1, groupId: 21, curriculumId: 41, isActive: true }, { id: 2, groupId: 21, curriculumId: 49, isActive: true }],
    events: [
      { id: 101, title: 'Event', projectId: 10, courseId: 5, roomId: 301, start: new Date(5), end: new Date(6), extendedProps: { course: { title: 'typed by hand' } } },
      { id: 102, title: 'Older event', projectId: 10, courseId: 95, roomId: 309, start: new Date(7), end: new Date(8) },
      { id: 103, title: 'Welcome event', projectId: 10, supportActivityId: 1, start: new Date(9), end: new Date(10) },
      { id: 104, title: 'Older welcome event', projectId: 10, supportActivityId: 9, start: new Date(11), end: new Date(12) },
      { id: 901, title: 'Foreign event', projectId: 90, courseId: 95, start: new Date(5), end: new Date(6) }
    ],
    event_attendees: [{ id: 1, eventsId: 101, enrolleeId: 501 }, { id: 2, eventsId: 101, enrolleeId: 503 }, { id: 9, eventsId: 901, enrolleeId: 591 }],
    event_groups: [{ id: 1, eventsId: 101, groupId: 21 }, { id: 2, eventsId: 101, groupId: 29 }],
    event_instructors: [{ id: 1, eventId: 101, instructorId: 51, role: 'main' }, { id: 2, eventId: 101, instructorId: 59, role: 'assistant' }]
  });
}
reset();
useAsSharedClient(() => store);

// The route, its request for project 10 (and for 90), and what of A's own it must show
const ROUTES = [
  ['fetchEvents', 'POST', (id) => ({ projectId: id }), ['Event', 'Older event', 'Course five', 'Module', 'Activity', 'Welcome', 'Curriculum', 'Group', 'own@example.test', 'Own note']],
  ['fetchSingleProject', 'POST', (id) => ({ id }), ['Project ten', 'Recipient', 'Event', 'Older event', 'Course five', 'Module', 'Lead', 'Curriculum', 'Group', 'own@example.test', 'Own note', 'Own bio']],
  ['fetchProjectSettings', 'POST', (id) => ({ projectId: id }), ['Project ten', 'Recipient', 'Lead', 'Plan', 'TOPIC', 'Curriculum', 'Own bio', '555']],
  ['fetchProjectAgenda', 'POST', (id) => ({ projectId: id }), ['Project ten', 'Recipient', 'Event', 'Older event', 'Course five', 'Module', 'Activity', 'Welcome', 'Room', 'Lead', 'Curriculum', 'Group', 'own@example.test', 'own tag', '555']],
  ['fetchProjects', 'GET', null, ['Project ten', 'Recipient', 'Curriculum', 'Own bio', '555']],
  ['fetchEnrolleCourseProgress', 'POST', null, ['own@example.test', 'Own note']]
];

async function call(orgContext, name, method, body = {}) {
  const route = (await import(new URL(`../../src/pages/api/projects/${name}.js`, import.meta.url).href)).default;
  const res = await callRoute(route, method, { body, orgContext });
  return { ...res, text: JSON.stringify(res.body) };
}

/** Every record under this name, at any depth. */
function all(value, name, found = []) {
  if (Array.isArray(value)) value.forEach((item) => all(item, name, found));
  else if (value !== null && typeof value === 'object') {
    for (const [field, inner] of Object.entries(value)) {
      if (field === name) found.push(inner);
      all(inner, name, found);
    }
  }
  return found;
}

/**
 * Places where something of the organization's own is missing, at any depth: a link without its
 * record, or a person of its own with an empty field. Events may have no course, room or activity.
 */
const LINKED = ['participant', 'instructor', 'course', 'curriculum', 'topic', 'training_recipient', 'groups'];
function gaps(value, path = '', found = []) {
  if (Array.isArray(value)) value.forEach((item, i) => gaps(item, `${path}[${i}]`, found));
  else if (value !== null && typeof value === 'object' && value.firstName !== 'Visiting') {
    const isEvent = 'eventType' in value;
    const expected = value.firstName === 'Own' ? ['tag', 'notes', 'phone', 'role', 'training_recipient'] : [...LINKED, ...('isRequired' in value ? ['role'] : [])];
    for (const field of expected) if (!isEvent && field in value && value[field] === null) found.push(`${path}.${field}`);
    for (const [field, inner] of Object.entries(value)) gaps(inner, `${path}.${field}`, found);
  }
  return found;
}

for (const [name, method, request, shown] of ROUTES) {
  test(`${name}: everything of the organization's own, and nothing of the other's but a visitor's name and email`, async () => {
    reset();
    const res = await call(A, name, method, request ? request(10) : { courseId: 5 });
    assert.equal(res.statusCode, 200, res.text);
    for (const value of shown) assert.ok(res.text.includes(`"${value}"`), `shows ${value}`);
    assert.doesNotMatch(res.text, /Foreign|"sub_organization":\d|stored-login|stored-preference/);
    const people = [...all(res.body, 'participant'), ...all(res.body, 'instructor')].filter((person) => person?.firstName === 'Visiting');
    for (const person of people) {
      const filled = Object.keys(person).filter((field) => person[field] !== null && !(Array.isArray(person[field]) && person[field].length === 0));
      assert.deepEqual(filled.filter((field) => !['id', 'firstName', 'lastName', 'fullName', 'email'].includes(field)), []);
    }
    if (name !== 'fetchEnrolleCourseProgress') assert.ok(people.length > 0, 'the visitor is listed');
    assert.deepEqual(gaps(res.body), []);
    const event = all(res.body, 'events').flat().find((row) => row?.id === 101);
    if (event) assert.deepEqual([event.course.title, event.event_groups.length], ['Course five', 1]);
  });

  if (request) {
    test(`${name}: a project of another organization is not found, like one that does not exist`, async () => {
      reset();
      const [other, missing] = [await call(A, name, method, request(90)), await call(A, name, method, request(12345))];
      assert.deepEqual([other.statusCode, other.text], [404, missing.text]);
      assert.equal(missing.statusCode, 404);
      assert.equal((await call(B, name, method, request(90))).statusCode, 200);
    });
  }
}

test('who has not finished a course: only enrolments of the organization\'s own projects', async () => {
  reset();
  const { body } = await call(A, 'fetchEnrolleCourseProgress', 'POST', { courseId: 5 });
  assert.deepEqual(body.map((person) => [person.firstName, person.email, person.notes, person.roleId]), [['Own', 'own@example.test', 'Own note', 61], ['Visiting', 'visitor@example.test', null, null]]);
});

test('an event keeps its place when its course is not shown, and its own settings are untouched', async () => {
  reset();
  const { body } = await call(A, 'fetchProjectAgenda', 'POST', { projectId: 10 });
  const events = Object.fromEntries(body.data.events.map((event) => [event.id, event]));
  assert.equal(events[101].room.name, 'Room');
  assert.deepEqual([events[102].title, events[102].course, events[102].room], ['Older event', null, null]);
  assert.deepEqual([events[103].supportActivity.title, events[104].supportActivity], ['Welcome', null]);
  assert.deepEqual(events[101].extendedProps, { course: { title: 'typed by hand' } });
  assert.ok(events[101].start instanceof Date);
  assert.deepEqual(events[101].event_instructors.map((row) => [row.role, row.instructor.firstName, row.instructor.phone]), [['main', 'Own', '555'], ['assistant', 'Visiting', null]]);
});

test('a project whose company belongs to another organization: neither the company nor its rooms', async () => {
  for (const [name, method, request] of ROUTES.filter((route) => route[2] || route[0] === 'fetchProjects')) {
    reset();
    store.tables.projects[0].trainingRecipientId = 39;
    const res = await call(A, name, method, request ? request(10) : {});
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.text, /Foreign/, name);
    if (name === 'fetchProjectAgenda') assert.deepEqual(res.body.data.rooms, []);
  }
});

test('a record whose owner the query did not select is not shown', () => {
  assert.deepEqual(projectAnswer({ course: { id: 5, title: 'x' }, room: { id: 1 }, role: 'main' }, [1]), { course: null, room: null, role: 'main' });
  assert.deepEqual(projectAnswer({ participant: { id: 'p', firstName: 'F', lastName: 'L', email: 'e', notes: 'n', toolAccesses: [1] } }, [1]), { participant: { id: 'p', firstName: 'F', lastName: 'L', email: 'e', notes: null, toolAccesses: [] } });
  assert.deepEqual(projectAnswer({ course: { ...own, id: 5 } }, []), { course: null });
});

test('an own person linked to another organization\'s role or company: the person is shown, those are not', () => {
  const person = { id: 'p', firstName: 'F', lastName: 'L', email: 'e', sub_organization: 1, role: { id: 69, title: 'x', ...foreign }, training_recipient: { id: 31, name: 'r', ...own }, credentials: {}, profilePrefs: {} };
  assert.deepEqual(projectAnswer([{ participant: { id: 1, participant: person } }], [1]), [{ participant: { id: 1, participant: { id: 'p', firstName: 'F', lastName: 'L', email: 'e', role: null, training_recipient: { id: 31, name: 'r' } } } }]);
});

test('the list of free-form fields is the schema\'s, and the fields never sent exist', () => {
  const { models } = Prisma.dmmf.datamodel;
  const freeForm = new Set(models.flatMap((model) => model.fields.filter((field) => field.type === 'Json').map((field) => field.name)));
  assert.deepEqual([...FREE_FORM_FIELDS].sort(), [...freeForm].sort());
  const participant = models.find((model) => model.name === 'participants').fields.map((field) => field.name);
  assert.deepEqual(PERSON_FIELDS_NEVER_SENT.filter((field) => !participant.includes(field)), []);
});
