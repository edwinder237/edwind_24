// Run with: node --test tests/unit/courseFields.test.mjs
// The routes of a course itself, of its instructors, its curriculums and its roles say what they accept.
// Here: what their windows really send is saved, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, fillRow, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ??= 'sk_test_made_up'; // the limit on courses is in the subscription code
register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // the fields that the screens send along
  const own = { sub_organizationId: 1 };
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }],
    subscriptions: [fillRow('subscriptions', { id: 'sub-a', organizationId: 'org-a', planId: 'plan-a', status: 'active', customLimits: { maxCourses: 50 } })],
    subscription_plans: [fillRow('subscription_plans', { id: 'plan-a', planId: 'essential' })],
    courses: [{ id: 10, title: 'Course', createdBy: 'user_a', version: '1.0.0', isActive: true, ...own }],
    modules: [{ id: 20, title: 'Module', courseId: 10, published: true }],
    curriculums: [{ id: 40, title: 'One', ...own }, { id: 41, title: 'Two', ...own }],
    curriculum_courses: [{ id: 45, curriculumId: 40, courseId: 10 }],
    instructors: [fillRow('instructors', { id: 50, firstName: 'Ann', lastName: 'One', ...own }), fillRow('instructors', { id: 51, firstName: 'Ben', lastName: 'Two', ...own })],
    course_instructors: [],
    sub_organization_participant_role: [{ id: 60, title: 'Welder', isActive: true, ...own }, { id: 61, title: 'Checker', isActive: true, ...own }],
    course_participant_roles: [{ id: 70, courseId: 10, roleId: 60, isRequired: true }],
    module_participant_roles: [{ id: 71, moduleId: 20, roleId: 60, isRequired: true }],
    user: [{ id: 'u-1', workos_user_id: 'user_a', email: 'a@example.test', name: 'A' }]
  });
});

const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const names = ['createCourse', 'activateCourse', 'deactivateCourse', 'deleteCourse', 'duplicate', 'curriculum-assignments', 'instructors', 'manage-role-assignments', 'manage-module-role-assignments', 'bulk-role-assignments'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/courses/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = (name, method, body = {}, query = {}) => callRoute(routes[name], method, { orgContext, query, body: JSON.parse(JSON.stringify(body)) });
const only = (row, names) => Object.fromEntries(names.map((name) => [name, row[name]]));
const course = () => store.tables.courses.find((one) => one.id === 10);

// As the window "Add course" sends it
const WINDOW = {
  title: 'New course', translatedTitle: '', summary: '', description: '', language: 'english', deliveryMethod: 'in-person', level: 'beginner', courseCategory: 'technical',
  courseStatus: 'draft', CourseType: 'training', targetAudience: '', maxParticipants: '10', code: 'W-1', tags: '', accessRestrictions: '', certification: '', resources: '',
  goLiveDate: '2027-03-01T12:00:00.000Z', deadline: '2027-04-01T12:00:00.000Z', published: false, isMandatoryToAllRole: false
};

test('a course that is added is saved as its window sends it', async () => {
  const res = await send('createCourse', 'POST', WINDOW);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const made = store.tables.courses.find((one) => one.id === res.body.courseId);
  const { description, ...fields } = WINDOW;
  const expected = Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, value === '' ? null : value]));
  assert.deepEqual(JSON.parse(JSON.stringify(only(made, Object.keys(fields)))), { ...expected, maxParticipants: 10 });
  assert.deepEqual(only(made, ['version', 'createdBy', 'sub_organizationId']), { version: '1.0.0', createdBy: 'user_a', sub_organizationId: 1 });
});

test('a course with only a title gets the usual start', async () => {
  const { courseId } = (await send('createCourse', 'POST', { title: 'Bare', maxParticipants: 0, published: null, backgroundImg: `data:image/png;base64,${'A'.repeat(900_000)}` })).body;
  const made = store.tables.courses.find((one) => one.id === courseId);
  assert.deepEqual(only(made, ['language', 'courseStatus', 'published', 'maxParticipants', 'isMandatoryToAllRole']), { language: 'english', courseStatus: 'draft', published: false, maxParticipants: null, isMandatoryToAllRole: false });
  assert.equal(made.backgroundImg.length, 900_022, 'the picture itself');
  await send('createCourse', 'POST', { title: 'Not a word about it' });
  assert.equal(store.tables.courses.at(-1).published, false);
});

test('off, on, copied and deleted', async () => {
  for (const [name, isActive] of [['deactivateCourse', false], ['activateCourse', true]]) {
    assert.equal((await send(name, 'PUT', {}, { id: '10' })).statusCode, 200);
    assert.equal(course().isActive, isActive);
  }
  const copy = await send('duplicate', 'POST', { id: 10 });
  assert.deepEqual([copy.statusCode, copy.body.course.title, copy.body.course.moduleCount], [200, 'Course (Copy)', 1]);
  const used = await send('deleteCourse', 'DELETE', {}, { id: '10' });
  assert.deepEqual([used.statusCode, used.body.error, used.body.message], [400, ...Array(2).fill('Cannot delete course. It is currently being used in curriculums or scheduled events. Please remove these associations first.')]);
  store.tables.curriculum_courses = [];
  assert.equal((await send('deleteCourse', 'DELETE', {}, { id: '10' })).statusCode, 200);
  assert.deepEqual([course().isActive, course().deletedBy], [false, 'user_a']);
});

test('the curriculums that a course is in, also none', async () => {
  const inside = () => store.tables.curriculum_courses.map((one) => one.curriculumId);
  for (const curriculumIds of [[41, '40'], []]) {
    assert.equal((await send('curriculum-assignments', 'POST', { courseId: 10, curriculumIds })).statusCode, 200);
    assert.deepEqual(inside(), curriculumIds.map(Number));
  }
  assert.equal((await send('curriculum-assignments', 'GET', {}, { courseId: '10' })).body.availableCurriculums.length, 2);
});

test('instructors: added, another role, removed', async () => {
  const query = { courseId: '10' };
  const list = async () => (await send('instructors', 'GET', {}, query)).body.instructors.map((one) => `${one.instructor.firstName} ${one.role}`);
  assert.equal((await send('instructors', 'POST', { instructorId: 50, role: 'assistant' }, query)).statusCode, 201);
  assert.equal((await send('instructors', 'POST', { instructorId: '51' }, query)).statusCode, 201);
  assert.deepEqual(await list(), ['Ann assistant', 'Ben main']);
  const twice = await send('instructors', 'POST', { instructorId: 50 }, query);
  assert.deepEqual([twice.statusCode, twice.body.error, twice.body.message], [400, ...Array(2).fill('Instructor is already assigned to this course')]);
  assert.equal((await send('instructors', 'PUT', { instructorId: 50, role: 'substitute' }, query)).statusCode, 200);
  assert.equal((await send('instructors', 'DELETE', { instructorId: 51 }, query)).statusCode, 200);
  assert.deepEqual(await list(), ['Ann substitute']);
});

for (const [route, table, of, number, saved] of [['manage-role-assignments', 'course_participant_roles', 'courseId', 10, 70], ['manage-module-role-assignments', 'module_participant_roles', 'moduleId', 20, 71]]) {
  test(`${route}: a role added, changed, removed`, async () => {
    const list = async () => (await send(route, 'GET', {}, { [of]: String(number) })).body.assignments.map((one) => `${one.role.title} ${one.isRequired}`).sort();
    assert.deepEqual(await list(), ['Welder true']);
    assert.equal((await send(route, 'POST', { [of]: number, roleId: 61, isRequired: false })).statusCode, 201);
    assert.deepEqual(await list(), ['Checker false', 'Welder true']);
    assert.equal((await send(route, 'POST', { [of]: number, roleId: 61 })).statusCode, 400, 'only once');
    assert.equal((await send(route, 'PUT', { id: saved, isRequired: false })).statusCode, 200);
    assert.equal((await send(route, 'PUT', { id: saved })).statusCode, 200, 'nothing sent, nothing changed');
    assert.deepEqual(await list(), ['Checker false', 'Welder false']);
    assert.equal((await send(route, 'DELETE', {}, { id: String(saved) })).statusCode, 200);
    assert.equal((await send(route, 'POST', { [of]: number, roleId: 60 })).statusCode, 201);
    assert.deepEqual(await list(), ['Checker false', 'Welder true'], 'required when nothing is said');
    assert.ok(store.tables[table].every((one) => one[of] === number));
  });
}

test('many changes of roles at once', async () => {
  const operations = [
    { type: 'CREATE', entityType: 'course', entityId: 10, roleId: 61 },
    { type: 'CREATE', entityType: 'module', entityId: '20', roleId: '61', isRequired: false },
    { type: 'UPDATE', entityType: 'course', assignmentId: 70, isRequired: false },
    { type: 'DELETE', entityType: 'module', assignmentId: 71 }
  ];
  const res = await send('bulk-role-assignments', 'POST', { operations });
  assert.deepEqual([res.statusCode, res.body.totalOperations], [200, 4], JSON.stringify(res.body));
  const all = await send('bulk-role-assignments', 'GET', {}, { courseId: '10' });
  const says = (list) => list.map((one) => `${one.role.title} ${one.isRequired}`).sort();
  assert.deepEqual([says(all.body.course.assignments), says(all.body.modules[0].assignments)], [['Checker true', 'Welder false'], ['Checker false']]);
});

const NUMBER = (what, field = 'id') => ({ [field]: `The ${what}'s number isn't a number` });
const OPERATION = { type: 'CREATE', entityType: 'course', entityId: 10, roleId: 61 };
const REFUSED = [
  ['createCourse', 'POST', { summary: 'x' }, {}, { title: 'The title is missing' }],
  ['createCourse', 'POST', { title: 'x', maxParticipants: 'ten', deadline: '0027-01-01', published: 'maybe' }, {}, { maxParticipants: 'The number of participants isn\'t a number', deadline: 'The deadline can\'t be read', published: 'Published isn\'t a yes or a no' }],
  ['activateCourse', 'PUT', {}, { id: 'x' }, NUMBER('course')],
  ['deactivateCourse', 'PUT', {}, { id: '10abc' }, NUMBER('course')],
  ['deleteCourse', 'DELETE', {}, {}, { id: 'The course\'s number is missing' }],
  ['duplicate', 'POST', { id: '1e1' }, {}, NUMBER('course')],
  ['curriculum-assignments', 'POST', { courseId: 10 }, {}, { curriculumIds: 'The list of curriculums is missing' }],
  ['curriculum-assignments', 'POST', { courseId: 10, curriculumIds: ['x'] }, {}, { curriculumIds: 'The list of curriculums can\'t be read: a curriculum\'s number isn\'t a number' }],
  ['instructors', 'GET', {}, {}, { courseId: 'The course\'s number is missing' }],
  ['instructors', 'PUT', { instructorId: 50 }, { courseId: '10' }, { role: 'The role is missing' }],
  ['instructors', 'DELETE', {}, { courseId: '10' }, { instructorId: 'The instructor\'s number is missing' }],
  ['manage-role-assignments', 'POST', { courseId: 10 }, {}, { roleId: 'The role\'s number is missing' }],
  ['manage-module-role-assignments', 'PUT', { id: 71, isRequired: 'perhaps' }, {}, { isRequired: 'Required isn\'t a yes or a no' }],
  ['bulk-role-assignments', 'POST', {}, {}, { operations: 'The list of operations is missing' }],
  ['bulk-role-assignments', 'POST', { operations: [OPERATION, { ...OPERATION, type: 'READ' }] }, {}, { operations: 'The list of operations can\'t be read: an operation can\'t be read: its type isn\'t one of: CREATE, UPDATE, DELETE' }],
  ['bulk-role-assignments', 'POST', { operations: Array(2001).fill(OPERATION) }, {}, { operations: 'The list of operations has more than 2000 in it' }]
];

test('a wrong request is refused with a sentence per field, and nothing is written', async () => {
  for (const [name, method, body, query, expected] of REFUSED) {
    const res = await send(name, method, body, query);
    assert.deepEqual([res.statusCode, res.body.details?.fields], [400, expected], `${method} ${name}`);
  }
  // What an operation needs depends on its type
  for (const operation of [{ ...OPERATION, roleId: null }, { ...OPERATION, entityId: null }, { type: 'DELETE', entityType: 'course' }]) {
    const res = await send('bulk-role-assignments', 'POST', { operations: [operation] });
    assert.deepEqual([res.statusCode, res.body.error], [400, 'Invalid operation']);
  }
  assert.deepEqual(store.writes, []);
});
