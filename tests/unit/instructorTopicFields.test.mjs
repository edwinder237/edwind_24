// Run with: node --test tests/unit/instructorTopicFields.test.mjs
// The routes of the instructors and the topics say what they accept.
// Here: what their screens really send is saved, what isn't sent stays, and a refusal says what is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Not real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const person = (id, firstName, rest) => ({ id, firstName, lastName: 'Stone', email: `${id}@example.test`, phone: '555-0100', bio: 'Teaches', expertise: ['First aid'], instructorType: 'assistant', status: 'active', profileImage: 'https://pictures.example.test/1', hourlyRate: 9, createdBy: 'x', sub_organizationId: 1, ...rest });
test.beforeEach((t) => {
  t.mock.method(console, 'warn', () => {}); // what isn't in the list of a route
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own', status: 'active' }, { id: 'org-b', title: 'Other', status: 'active' }],
    sub_organizations: [{ id: 1, title: 'Main', organizationId: 'org-a' }, { id: 2, title: 'Second', organizationId: 'org-a' }, { id: 9, title: 'Foreign', organizationId: 'org-b' }],
    instructors: [person(20, 'Ann'), person(21, 'Bo', { instructorType: 'main', status: 'inactive' }), person(99, 'Foreign', { sub_organizationId: 9 })],
    topics: [
      { id: 30, title: 'SAFETY', description: 'Be careful', color: 'red', icon: 'shield', isActive: true, createdBy: 'x', sub_organizationId: 1 },
      { id: 31, title: 'OLD', description: 'Before', color: 'blue', icon: 'clock', isActive: false, createdBy: 'x', sub_organizationId: 1 },
      { id: 32, title: 'TOOLS', isActive: true, createdBy: 'x', sub_organizationId: 1 },
      { id: 39, title: 'FOREIGN', isActive: true, createdBy: 'x', sub_organizationId: 9 },
    ],
    curriculums: [{ id: 40, title: 'One', sub_organizationId: 1 }],
    curriculum_topics: [{ id: 41, curriculumId: 40, topicId: 31 }],
    course_topics: [],
  });
});

const orgContext = { subOrganizationIds: [1, 2], userId: 'user_a', organizationId: 'org-a', isAdmin: true, permissions: [] };
const names = [...['createInstructor', 'updateInstructor', 'deleteInstructor', 'fetchInstructors'].map((name) => `instructors/${name}`), 'topics/index', 'topics/[id]'];
const routes = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await import(new URL(`../../src/pages/api/${name}.js`, import.meta.url).href)).default])));
/** As a browser sends it */
const send = async (name, method, body = {}, query = {}) => { const { statusCode: status, body: answer } = await callRoute(routes[name], method, { orgContext, query, body: JSON.parse(JSON.stringify(body)) }); return { status, body: answer }; };
/** What is wrong with it: the sentence of each field, or the one sentence */
const wrong = async (...asked) => { const { status, body } = await send(...asked); return [status, body.details?.fields ?? body.error]; };
const only = (row, fields) => fields.map((name) => row[name]);

// ---------- instructors ----------

const FIELDS = ['firstName', 'lastName', 'email', 'phone', 'bio', 'expertise', 'instructorType', 'status', 'profileImage', 'hourlyRate'];
const instructor = (id = 20) => only(store.tables.instructors.find((one) => one.id === id), FIELDS);
// As the window of an instructor sends it
const WINDOW = { firstName: 'Cy', lastName: 'Lee', email: 'cy@example.test', phone: '', expertise: [], instructorType: 'main', status: 'active' };
const CY = ['Cy', 'Lee', 'cy@example.test', null, undefined, [], 'main', 'active', undefined, null];

test('a new instructor: as the window sends it, by name only, and with everything', async () => {
  const { status, body } = await send('instructors/createInstructor', 'POST', { ...WINDOW, createdBy: 'somebody else' });
  assert.deepEqual([status, only(body.instructor, FIELDS).map((value) => value ?? null), body.data], [201, CY.map((value) => value ?? null), body.instructor]);
  assert.equal(store.tables.instructors.at(-1).createdBy, 'user_a');

  const named = (await send('instructors/createInstructor', 'POST', { firstName: 'Di', lastName: 'Ray', email: 'di@example.test', expertise: null, instructorType: '', status: null, hourlyRate: 0 })).body.instructor;
  assert.deepEqual(only(named, ['expertise', 'instructorType', 'status', 'hourlyRate']), [[], 'main', 'active', null]);

  const whole = { ...WINDOW, email: 'whole@example.test', phone: '555-0101', bio: 'Long ago', expertise: ['First aid', 'Cranes'], instructorType: 'secondary', status: 'inactive', profileImage: 'https://pictures.example.test/2', hourlyRate: '25.5' };
  assert.deepEqual(only((await send('instructors/createInstructor', 'POST', whole)).body.instructor, FIELDS), Object.values({ ...Object.fromEntries(FIELDS.map((name) => [name, whole[name]])), hourlyRate: 25.5 }));

  const count = store.tables.instructors.length;
  assert.deepEqual(await wrong('instructors/createInstructor', 'POST', { firstName: '', email: 5, expertise: 'First aid', hourlyRate: 'a lot' }), [400, { firstName: 'The first name is missing', lastName: 'The last name is missing', email: 'The email can\'t be read', expertise: 'The list of expertise can\'t be read', hourlyRate: 'The hourly rate isn\'t a number' }]);
  assert.deepEqual(await wrong('instructors/createInstructor', 'POST', { firstName: 'Ed', lastName: 'Fox', email: '' }), [400, { email: 'The email is missing' }]);
  assert.equal(store.tables.instructors.length, count);
});

test('an instructor is changed: what isn\'t sent stays, and what it needs can\'t be emptied', async () => {
  const before = instructor();
  for (const sent of [{}, { firstName: '', lastName: null, email: '', expertise: null, instructorType: '', status: null }]) assert.equal((await send('instructors/updateInstructor', 'PUT', { id: 20, ...sent })).status, 200);
  assert.deepEqual(instructor(), before);

  // The window of one that has no address yet leaves the address out
  const { email, ...window } = WINDOW;
  await send('instructors/updateInstructor', 'PUT', { id: '20', ...window });
  assert.deepEqual(instructor(), ['Cy', 'Lee', '20@example.test', null, 'Teaches', [], 'main', 'active', 'https://pictures.example.test/1', 9]);
  await send('instructors/updateInstructor', 'PUT', { id: 20, email, status: 'inactive', bio: '', profileImage: null, expertise: ['Cranes'] });
  assert.deepEqual(instructor(), ['Cy', 'Lee', 'cy@example.test', null, null, ['Cranes'], 'main', 'inactive', null, 9]);
});

test('an instructor\'s hourly rate', async () => {
  const at = async (hourlyRate) => { store.tables.instructors[0].hourlyRate = 9; const { status, body } = await send('instructors/updateInstructor', 'PUT', { id: 20, hourlyRate }); return [status, body.error, store.tables.instructors[0].hourlyRate]; };
  for (const [rate, kept] of [[undefined, 9], [null, null], ['', null], [0, null], ['25.5', 25.5], [30, 30]]) assert.deepEqual(await at(rate), [200, undefined, kept], String(rate));
  for (const rate of ['a lot', '25 dollars', [1]]) assert.deepEqual(await at(rate), [400, 'The hourly rate isn\'t a number', 9], String(rate));
});

test('the list of instructors: all, the active ones, one type', async () => {
  const asked = async (query) => (await send('instructors/fetchInstructors', 'GET', {}, query)).body.map((one) => one.firstName);
  assert.deepEqual([await asked({}), await asked({ status: 'active' }), await asked({ instructorType: 'main', status: '' })], [['Ann', 'Bo'], ['Ann'], ['Bo']]);
  assert.deepEqual(await wrong('instructors/fetchInstructors', 'GET', {}, { status: ['active', 'inactive'] }), [400, { status: 'The status can\'t be read' }]);
  assert.equal((await send('instructors/deleteInstructor', 'DELETE', {}, { id: '21' })).status, 200);
  assert.deepEqual(await asked({}), ['Ann']);
});

// ---------- topics ----------

const TOPIC = ['title', 'description', 'color', 'icon', 'isActive'];
const topic = (id = 30) => store.tables.topics.find((one) => one.id === id);
const EMPTY = { description: '', color: '', icon: '' }; // as the window of a topic sends what isn't filled in

test('a new topic: as the window and the field of a project send it', async () => {
  const { status, body } = await send('topics/index', 'POST', { title: ' CRANES ', ...EMPTY, description: ' Lifting ' });
  assert.deepEqual([status, ...only(body, TOPIC), body.sub_organizationId, body.createdBy, body.usageCount], [201, 'CRANES', 'Lifting', null, null, true, 1, 'user_a', 0]);
  assert.deepEqual(only((await send('topics/index', 'POST', { title: 'LADDERS', description: null, color: 'green', icon: 'up', sub_organizationId: '2' })).body, [...TOPIC, 'sub_organizationId']), ['LADDERS', null, 'green', 'up', true, 2]);

  const count = store.tables.topics.length;
  for (const [sent, answer] of [
    [{ title: '', color: 5 }, [400, { title: 'The title is missing', color: 'The colour can\'t be read' }]],
    [{ title: '  ' }, [400, 'The title is missing']],
    [{ title: 'NEW', sub_organizationId: '2x' }, [400, { sub_organizationId: 'The sub-organization\'s number isn\'t a number' }]],
    [{ title: 'NEW', sub_organizationId: 9 }, [400, 'Invalid sub-organization']],
    [{ title: ' SAFETY' }, [409, 'Topic with this title already exists in your organization']],
  ]) assert.deepEqual(await wrong('topics/index', 'POST', sent), answer, JSON.stringify(sent));
  assert.equal(store.tables.topics.length, count);
});

test('a topic that was deleted can be added again: it comes back, as it was typed now', async () => {
  const before = store.tables.topics.length;
  const { status, body } = await send('topics/index', 'POST', { title: 'OLD', ...EMPTY, color: 'green' });
  assert.deepEqual([status, body.id, ...only(body, TOPIC), body.createdBy, topic(31).updatedBy], [201, 31, 'OLD', null, 'green', null, true, 'x', 'user_a']);
  assert.equal(store.tables.topics.length, before);
  assert.deepEqual(store.tables.curriculum_topics.map((one) => one.topicId), [31], 'where it was in use, it still is');

  // Deleted and added again, by hand
  assert.equal((await send('topics/[id]', 'DELETE', {}, { id: '30' })).status, 200);
  assert.equal((await send('topics/index', 'POST', { title: 'SAFETY' })).body.id, 30);

  // Another sub-organization has its own titles, and its own deleted topics
  assert.deepEqual(only((await send('topics/index', 'POST', { title: 'SAFETY', sub_organizationId: 2 })).body, ['title', 'sub_organizationId']), ['SAFETY', 2]);
  assert.equal(topic(30).sub_organizationId, 1);
  store.tables.topics.push({ ...topic(31), id: 33, title: 'GONE', isActive: false });
  assert.notEqual((await send('topics/index', 'POST', { title: 'GONE', sub_organizationId: 2 })).body.id, 33);
  assert.equal(topic(33).isActive, false);
});

test('the list of topics: by title, of the own organization, without the deleted ones', async () => {
  assert.deepEqual((await send('topics/index', 'GET')).body.map(({ title, organization }) => [title, organization]), [['SAFETY', 'Main'], ['TOOLS', 'Main']]);
  await send('topics/[id]', 'DELETE', {}, { id: '30' });
  assert.deepEqual([(await send('topics/index', 'GET')).body.map(({ title }) => title), topic().updatedBy], [['TOOLS'], 'user_a']);
});

test('a topic is changed: as its window sends it, and only what was sent', async () => {
  const answer = (await send('topics/[id]', 'PUT', { title: 'SAFETY', isActive: '' }, { id: '30' })).body;
  assert.deepEqual(only(topic(), TOPIC), ['SAFETY', 'Be careful', 'red', 'shield', true]);
  assert.deepEqual([topic().updatedBy, answer.updatedBy, answer.organization], ['user_a', 'user_a', 'Main']);
  assert.deepEqual(only((await send('topics/[id]', 'PUT', { title: ' SAFE ', ...EMPTY, color: 'green' }, { id: '30' })).body, TOPIC), ['SAFE', null, 'green', null, true]);
  for (const [description, kept] of [[' Wear a hat ', 'Wear a hat'], ['  ', null]]) { await send('topics/[id]', 'PUT', { title: 'SAFE', description, isActive: false }, { id: 30 }); assert.deepEqual(only(topic(), TOPIC), ['SAFE', kept, 'green', null, false]); }

  const before = structuredClone(store.tables.topics);
  for (const [sent, answer] of [
    [{ color: 'red' }, [400, { title: 'The title is missing' }]],
    [{ title: ' ' }, [400, 'The title is missing']],
    [{ title: 'SAFE', isActive: 'maybe' }, [400, { isActive: 'Active isn\'t a yes or a no' }]],
    [{ title: 'TOOLS' }, [409, 'Topic with this title already exists in your organization']],
    [{ title: 'OLD' }, [409, 'A deleted topic has this title. Use another one, or add a topic with this title to get it back.']],
  ]) assert.deepEqual(await wrong('topics/[id]', 'PUT', sent, { id: 30 }), answer, JSON.stringify(sent));
  assert.deepEqual(store.tables.topics, before);
  assert.equal((await send('topics/[id]', 'GET', {}, { id: '30' })).body.title, 'SAFE');

  // The same title in another sub-organization isn't in the way
  store.tables.topics.push({ ...topic(32), id: 34, title: 'SECOND', sub_organizationId: 2 });
  assert.deepEqual([(await send('topics/[id]', 'PUT', { title: 'TOOLS' }, { id: 34 })).status, topic(34).title], [200, 'TOOLS']);
});

// ---------- which one ----------

const ASKED = [
  ['instructors/updateInstructor', 'PUT', 'body', { id: 99, firstName: 'New' }, 'The instructor\'s number'],
  ['instructors/deleteInstructor', 'DELETE', 'query', { id: 99 }, 'The instructor\'s number'],
  ['topics/[id]', 'GET', 'query', { id: 39 }, 'The topic\'s number'],
  ['topics/[id]', 'PUT', 'query', { id: 39 }, 'The topic\'s number'],
  ['topics/[id]', 'DELETE', 'query', { id: 39 }, 'The topic\'s number'],
];

test('a number that isn\'t one is refused with its name, and another organization\'s is answered like one that doesn\'t exist', async () => {
  for (const [name, method, where, sent, what] of ASKED) {
    const ask = (id) => (where === 'body' ? wrong(name, method, { ...sent, id }) : wrong(name, method, { title: 'NEW' }, { id }));
    const before = structuredClone(store.tables);
    for (const [value, says] of [[undefined, 'is missing'], [null, 'is missing'], ['', 'is missing'], ['12x', 'isn\'t a number'], [-1, 'isn\'t a number'], [2 ** 31, 'is too large']]) {
      assert.deepEqual(await ask(value), [400, { id: `${what} ${says}` }], `${method} ${name} ${value}`);
    }
    const [theirs, none] = [await ask(sent.id), await ask(999)];
    const found = name.startsWith('topics') ? 'Topic not found' : 'Instructor not found';
    assert.deepEqual([theirs, none], [[404, found], [404, found]], `${method} ${name}`);
    assert.deepEqual(store.tables, before, `${method} ${name}`);
  }
});
