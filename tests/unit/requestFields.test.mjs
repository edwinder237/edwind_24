// Run with: node --test tests/unit/requestFields.test.mjs
// A request without what a route needs gets a 400 with a sentence that says what is missing. A complete
// one gets the answer it always got. Through the real handler, with an in-memory database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = process.env.STRIPE_SECRET_KEY = 'made-up'; // not a real one, and nothing leaves this machine
globalThis.fetch = async (url) => { throw new Error(`no test reaches the network: ${url}`); };

let store;
useAsSharedClient(() => store);
const { readAmount, requireDate, requireId, requireList, requireRecords } = await import('../../src/lib/api/requestFields.js');

test.beforeEach((t) => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); });

/** What a route answers, or what it threw: the shared handler makes that answer of it */
async function ask(name, { method = 'POST', body = {}, query = {}, cookies = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${name}.js`);
  const res = makeRes();
  try {
    await route[method]({ method, body, cookies, query, headers: {}, orgContext: { subOrganizationIds: [1], userId: 'user_a' } }, res);
    return { status: res.statusCode, body: res.body };
  } catch (error) {
    if (!error.statusCode) throw error; // that would be a 500
    return { status: error.statusCode, says: error.message };
  }
}

/** What isn't the number of any record. The last ones are more than the database keeps for one */
const NO_NUMBER = [undefined, null, '', 'made-up', 0, -1, 1.5, true, 2 ** 31, '2147483648', 2 ** 53 - 1];

const list = (what) => ({ missing: `The list of ${what} is missing`, unreadable: `The list of ${what} can't be read` });
const NEED = [
  ['calendar/delete', { eventId: 7, events: [{ id: 7 }] }, 'events', list('events').missing],
  ['projects/addEmployees', { newEmployee: { id: 2 }, employees: [{ id: 1 }] }, 'employees', list('employees').missing],
  ['projects/addProject', { newProject: { id: 2 }, Projects: [{ id: 1 }] }, 'Projects', list('projects').missing],
  ['projects/removeProject', { projectCUID: 2, projects: [{ id: 1 }, { id: 2 }] }, 'projects', list('projects').missing],
  ['projects/addManyParticipants', { newParticipants: [{ id: 2 }], participants: [{ id: 1 }] }, 'participants', list('participants').missing],
  ['projects/addManyParticipants', { newParticipants: [{ id: 2 }], participants: [{ id: 1 }] }, 'newParticipants', list('new participants').missing],
  ['projects/updateParticipant', { index: 0, id: 'a', value: 'Two', participants: [{ uuid: 'a', group: 'One' }] }, 'participants', list('participants').missing]
];

test('a list that is missing, or isn\'t one: 400, and which one', async () => {
  for (const [name, whole, field, says] of NEED) {
    const { [field]: _, ...without } = whole;
    for (const body of [without, { ...whole, [field]: null }, { ...whole, [field]: 'made up' }, { ...whole, [field]: { length: 1 } }]) {
      assert.deepEqual(await ask(name, { body }), { status: 400, says }, `${name} ${JSON.stringify(body)}`);
    }
    const { status } = await ask(name);
    assert.equal(status, 400, `${name}, nothing at all`);
  }
});

test('a list whose items are read holds records', async () => {
  for (const [name, field, what] of [['projects/removeProject', 'projects', 'projects'], ['projects/updateParticipant', 'participants', 'participants']]) {
    for (const item of [null, 'text', 3]) assert.deepEqual(await ask(name, { body: { [field]: [{ id: 1 }, item] } }), { status: 400, says: list(what).unreadable }, `${name} ${item}`);
  }
});

test('a complete request gets the answer it always got, also with an empty list', async () => {
  const answers = Object.fromEntries(await Promise.all(NEED.map(async ([name, body]) => [name, await ask(name, { body })])));
  assert.deepEqual(answers['calendar/delete'], { status: 200, body: 7 });
  assert.deepEqual(answers['projects/addEmployees'], { status: 200, body: { employees: [{ id: 1 }, { id: 2 }] } });
  assert.deepEqual(answers['projects/addProject'], { status: 200, body: { Projects: [{ id: 2 }, { id: 1 }] } });
  assert.deepEqual(answers['projects/removeProject'], { status: 200, body: [{ id: 1 }] });
  assert.deepEqual(answers['projects/addManyParticipants'], { status: 200, body: { participants: [{ participant: { id: 2 } }, { id: 1 }] } });
  const { status, body } = answers['projects/updateParticipant'];
  assert.deepEqual([status, body.participant, body.projectIndex, body.value, body.participantsArray, body.groups.map((one) => one.groupName)], [200, 'a', 0, 'Two', [{ uuid: 'a', group: 'Two' }], ['Two']]);
  assert.deepEqual(await ask('projects/addProject', { body: { newProject: { id: 2 }, Projects: [] } }), { status: 200, body: { Projects: [{ id: 2 }] } });
  assert.deepEqual(await ask('projects/removeProject', { body: { projectCUID: 2, projects: [] } }), { status: 200, body: [] });
});

test('taking somebody out of a project needs their number there', async () => {
  const reset = () => {
    store = createSchemaDb({
      projects: [{ id: 10, title: 'Ten', sub_organizationId: 1 }, { id: 90, title: 'Foreign', sub_organizationId: 9 }],
      project_participants: [{ id: 501, projectId: 10, participantId: 'pa', status: 'active' }, { id: 502, projectId: 10, participantId: 'pb', status: 'active' }, { id: 591, projectId: 90, participantId: 'pc', status: 'active' }]
    });
  };
  const at = (participantId) => ask('projects/db-delete-project_participant', { body: { participantId } });
  const statuses = () => store.tables.project_participants.map((one) => one.status);
  reset();
  for (const value of [...NO_NUMBER, '501x', '12abc', [501], { id: 501 }]) {
    assert.deepEqual(await at(value), { status: 400, says: 'The participant\'s number is missing, or isn\'t a number' }, JSON.stringify(value));
  }
  for (const value of [999, 591]) assert.deepEqual(await at(value), { status: 404, says: 'Participant not found' });
  assert.deepEqual(statuses(), ['active', 'active', 'active']);
  for (const value of [501, '501']) {
    reset();
    assert.equal((await at(value)).status, 200);
    assert.deepEqual(statuses(), ['removed', 'active', 'active']);
  }
});

/** One project with a group, an event and a participant, and the same of another organization */
function twoProjects() {
  const one = (id, own) => ({ id, own });
  const both = [one(10, 1), one(90, 9)];
  store = createSchemaDb({
    projects: both.map(({ id, own }) => ({ id, title: `P${id}`, sub_organizationId: own })),
    curriculums: both.flatMap(({ id, own }) => [{ id: id + 1, title: `C${id}`, sub_organizationId: own }, { id: id + 7, title: `Free ${id}`, sub_organizationId: own }]),
    courses: both.map(({ id, own }) => ({ id: id + 2, title: `K${id}`, sub_organizationId: own })),
    groups: both.map(({ id }) => ({ id: id + 3, groupName: `G${id}`, projectId: id })),
    events: both.map(({ id }) => ({ id: id + 4, title: `E${id}`, projectId: id, courseId: id + 2, start: new Date(), end: new Date() })),
    participants: both.map(({ id, own }) => ({ id: `5b3a4c1e-0000-4000-8000-0000000000${id}`, firstName: 'P', lastName: `${id}`, sub_organization: own })),
    project_participants: both.map(({ id }) => ({ id: id + 5, projectId: id, participantId: `5b3a4c1e-0000-4000-8000-0000000000${id}`, status: 'active' })),
    course_checklist_items: both.map(({ id }) => ({ id: id + 6, title: `I${id}`, courseId: id + 2 })),
    event_attendees: [{ id: 700, eventsId: 14, enrolleeId: 15 }],
    group_participants: [{ id: 800, groupId: 13, participantId: 15 }],
    event_groups: [{ id: 850, eventsId: 14, groupId: 13 }],
    project_curriculums: [{ id: 900, projectId: 10, curriculumId: 11 }],
    curriculum_courses: [{ id: 910, curriculumId: 17, courseId: 12 }],
    training_recipients: both.map(({ id, own }) => ({ id: id + 8, name: `R${id}`, sub_organizationId: own })),
    notifications: [{ id: 19, title: 'N', isRead: false, sub_organizationId: 1 }],
    instructors: both.map(({ id, own }) => ({ id: id + 10, firstName: 'I', lastName: `${id}`, email: `i${id}@one.test`, sub_organizationId: own })),
    rooms: both.map(({ id }) => ({ id: id + 11, name: `Room ${id}`, trainingRecipientId: id + 8, capacity: 5 }))
  });
}
const N = { project: 'The project\'s number', curriculum: 'The curriculum\'s number', event: 'The event\'s number', group: 'The group\'s number', participant: 'The participant\'s number', course: 'The course\'s number', item: 'The checklist item\'s number', recipient: 'The training recipient\'s number', notification: 'The notification\'s number', instructor: 'The instructor\'s number' };
// Which route, how it is asked, what it is asked in full, the name of each number in it, and what it makes itself
const NUMBERS = [
  ['projects/add-curriculum', 'POST', { body: { projectId: 10, curriculumId: 11 } }, { projectId: N.project, curriculumId: N.curriculum }, 'project_curriculums'],
  ['projects/remove-curriculum', 'DELETE', { body: { projectId: 10, curriculumId: 11 } }, { projectId: N.project, curriculumId: N.curriculum }],
  ['projects/addEventGroup', 'POST', { body: { eventId: 14, groupId: 13 } }, { eventId: N.event, groupId: N.group }, 'event_groups'],
  ['projects/removeEventGroup', 'POST', { body: { eventId: 14, groupId: 13 } }, { eventId: N.event, groupId: N.group }],
  ['projects/removeEventParticipant', 'POST', { body: { eventId: 14, participantId: 15 } }, { eventId: N.event }],
  ['projects/remove-group', 'POST', { body: { groupId: 13 } }, { groupId: N.group }],
  ['projects/remove-participant-from-group', 'POST', { body: { groupId: 13, participantId: 15 } }, { groupId: N.group, participantId: N.participant }],
  ['projects/update-group', 'POST', { body: { groupId: 13, projectId: 10, updates: { groupName: 'New' } } }, { groupId: N.group, projectId: N.project }],
  ['projects/fetchParticipants', 'POST', { body: { projectId: 10 } }, { projectId: N.project }],
  ['projects/markParticipantNotNeeded', 'POST', { body: { courseId: 12, enrolleeId: 15, projectId: 10 } }, { courseId: N.course, enrolleeId: N.participant, projectId: N.project }],
  ['projects/updateProject', 'PUT', { body: { id: 10, title: 'New' } }, { id: N.project }],
  ['projects/checklist-progress', 'GET', { query: { projectId: 10 } }, { projectId: N.project }],
  ['projects/checklist-progress', 'POST', { body: { projectId: 10, checklistItemId: 16, completed: true } }, { projectId: N.project, checklistItemId: N.item }],
  ...['GET', 'POST', 'PUT', 'DELETE'].map((method) => ['projects/daily-focus', method, { query: { projectId: 10, date: '2026-12-31' }, body: { focus: 'Safety' } }, { projectId: N.project }]),
  ...['GET', 'POST', 'PUT', 'DELETE'].map((method) => ['projects/daily-training-notes', method, { query: { projectId: 10, date: '2026-12-31' } }, { projectId: N.project }]),
  ...['GET', 'POST'].map((method) => ['needs-analysis/index', method, { query: { projectId: 10 } }, { projectId: N.project }]),
  ['curriculums/add-course', 'POST', { body: { curriculumId: 17, courseId: 12 } }, { curriculumId: N.curriculum, courseId: N.course }, 'curriculum_courses'],
  ['curriculums/remove-course', 'DELETE', { body: { curriculumId: 17, courseId: 12 } }, { curriculumId: N.curriculum, courseId: N.course }],
  ['curriculums/delete', 'DELETE', { body: { id: 17 } }, { id: N.curriculum }],
  ['curriculums/deleteCurriculum', 'DELETE', { query: { id: 17 } }, { id: N.curriculum }],
  ['curriculums/duplicate', 'POST', { body: { id: 17 } }, { id: N.curriculum }],
  ['curriculums/fetchSingle', 'POST', { body: { curriculumId: 17 } }, { curriculumId: N.curriculum }],
  ['curriculums/update', 'PUT', { body: { id: 17, title: 'New' } }, { id: N.curriculum }],
  ['training-recipients/delete', 'DELETE', { body: { id: 18 } }, { id: N.recipient }],
  ['training-recipients/fetchSingle', 'GET', { query: { id: 18 } }, { id: N.recipient }],
  ['training-recipients/fetchActivity', 'GET', { query: { id: 18 } }, { id: N.recipient }],
  ['training-recipients/fetch-participants', 'GET', { query: { trainingRecipientId: 18 } }, { trainingRecipientId: N.recipient }],
  ['training-recipients/update', 'PUT', { body: { id: 18, name: 'New' } }, { id: N.recipient }],
  ['instructors/deleteInstructor', 'DELETE', { query: { id: 20 } }, { id: N.instructor }],
  ['instructors/updateInstructor', 'PUT', { body: { id: 20, bio: 'New', hourlyRate: '25.5' } }, { id: N.instructor }],
  ['participants/bulk-assign-group', 'POST', { body: { participantIds: [15], groupId: 13, projectId: 10 } }, { projectId: N.project }, 'group_participants'],
  ['calendar/db-create-event', 'POST', { body: { projectId: 10, newEvent: { title: 'New', start: '2026-12-31T10:00:00.000Z', end: '2026-12-31T11:00:00.000Z', allDay: false } } }, { projectId: N.project }],
];
/** The same question with something else in one place */
const withValue = (asked, field, value) => Object.fromEntries(Object.entries(asked).map(([part, given]) => [part, field in given ? { ...given, [field]: value } : given]));

test('a number that is missing, or isn\'t the number of any record: 400, which one, and nothing is asked of the database', async () => {
  for (const [name, method, asked, fields] of NUMBERS) {
    twoProjects();
    const before = structuredClone(store.tables);
    for (const [field, what] of Object.entries(fields)) {
      for (const value of [...NO_NUMBER, '13x']) {
        assert.deepEqual(await ask(name, { method, ...withValue(asked, field, value) }), { status: 400, says: `${what} is missing, or isn't a number` }, `${method} ${name} ${field} ${JSON.stringify(value)}`);
      }
    }
    assert.deepEqual(store.tables, before, name);
  }
});

test('the same number written in digits: the same answer, and the same is kept', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') });
  for (const [name, method, asked, fields, makes] of NUMBERS) {
    const results = [];
    for (const write of [Number, String]) {
      twoProjects();
      if (makes) store.tables[makes] = [];
      let question = structuredClone(asked);
      for (const field of Object.keys(fields)) question = withValue(question, field, write(asked.body?.[field] ?? asked.query?.[field]));
      if (method === 'DELETE') await ask(name, { ...asked, method: 'POST' }).catch(() => {}); // there is one to take away
      results.push([await ask(name, { method, ...question }), structuredClone(store.tables)]);
    }
    assert.ok([200, 201].includes(results[0][0].status), `${method} ${name}: ${JSON.stringify(results[0][0])}`);
    assert.deepEqual(results[1], results[0], `${method} ${name}`);
  }
});

test('somebody else\'s record gets the same answer as one that doesn\'t exist', async () => {
  for (const [name, method, asked, fields] of NUMBERS) {
    for (const field of Object.keys(fields)) {
      const own = asked.body?.[field] ?? asked.query?.[field];
      const answers = [];
      for (const value of [own + 80, 999]) {
        twoProjects();
        const rows = () => Object.values(store.tables).flat().length;
        const before = [rows(), JSON.stringify(store.tables.groups), JSON.stringify(store.tables.projects)];
        const { status, says, body } = await ask(name, { method, ...withValue(asked, field, value) });
        answers.push([status, says ?? body.error]);
        assert.deepEqual([rows(), JSON.stringify(store.tables.groups), JSON.stringify(store.tables.projects)], before, `${method} ${name} ${field} ${value}`);
      }
      assert.deepEqual(answers[0], answers[1], `${method} ${name} ${field}`);
      assert.equal(answers[0][0], 404, `${method} ${name} ${field}`);
    }
  }
});

test('somebody out of an event: by their number in the project or by who they are, and only in the own organization', async () => {
  const at = (eventId, participantId) => ask('projects/removeEventParticipant', { body: { eventId, participantId } });
  const who = (id) => `5b3a4c1e-0000-4000-8000-0000000000${id}`;
  for (const participantId of [15, '15', who(10)]) {
    twoProjects();
    assert.equal((await at(14, participantId)).status, 200, String(participantId));
    assert.deepEqual(store.tables.event_attendees, [], String(participantId));
  }
  for (const [eventId, participantId, says] of [[94, 95, 'Event not found'], [94, who(90), 'Event not found'], [14, 95, null], [14, who(90), 'Participant not enrolled in this project'], [14, 'nobody', 'Participant not enrolled in this project'], [99, 15, 'Event not found']]) {
    twoProjects();
    store.tables.event_attendees.push({ id: 701, eventsId: 94, enrolleeId: 95 });
    const answer = await at(eventId, participantId);
    assert.equal(answer.status, 404, `${eventId} ${participantId}`);
    if (says) assert.equal(answer.says, says, `${eventId} ${participantId}`);
    assert.equal(store.tables.event_attendees.length, 2, `${eventId} ${participantId}`);
  }
  for (const participantId of [...NO_NUMBER.filter((value) => value !== 'made-up'), { not: 'x' }, [15]]) {
    assert.deepEqual(await at(14, participantId), { status: 400, says: `${N.participant} is missing, or isn't a number` }, JSON.stringify(participantId));
  }
});

test('a day that is missing or can\'t be read: 400, and nothing is kept', async () => {
  twoProjects();
  const before = { ...structuredClone(store.tables), daily_focus: [], daily_training_notes: [] };
  const says = 'The day is missing, or can\'t be read';
  for (const name of ['projects/daily-focus', 'projects/daily-training-notes']) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      for (const date of [undefined, '', '0', 'made-up', '2026-13-45', '2025-02-30', '99999-01-01']) assert.deepEqual(await ask(name, { method, query: { projectId: '10', date }, body: { focus: 'Safety' } }), { status: 400, says }, `${method} ${name} ${date}`);
    }
    assert.deepEqual(await ask(name, { method: 'GET', query: { projectId: '10', date: 'made-up' } }), { status: 400, says }, name);
    assert.deepEqual(await ask(name, { method: 'GET', query: { projectId: '10' } }), { status: 200, body: [] }, `${name}: without a day it is all of them`);
  }
  for (const focus of [undefined, '', '  ', 5, { trim: 1 }]) assert.deepEqual(await ask('projects/daily-focus', { query: { projectId: '10', date: '2026-12-31' }, body: { focus } }), { status: 400, says: 'Focus text is required' }, String(focus));
  assert.deepEqual(store.tables, before);
});

test('a group without anything to change', async () => {
  twoProjects();
  for (const updates of [undefined, null, 'New']) assert.deepEqual(await ask('projects/update-group', { body: { groupId: 13, projectId: 10, updates } }), { status: 400, says: 'The changes are missing' });
  assert.equal(store.tables.groups[0].groupName, 'G10');
});

test('a curriculum and a training recipient need a name', async () => {
  twoProjects();
  const before = structuredClone(store.tables);
  for (const title of [undefined, null, '', '  ', 5, ['x']]) assert.deepEqual(await ask('curriculums/update', { method: 'PUT', body: { id: 17, title } }), { status: 400, says: 'The title is missing' }, String(title));
  for (const name of [undefined, null, '', 5, ['x']]) assert.deepEqual(await ask('training-recipients/update', { method: 'PUT', body: { id: 18, name } }), { status: 400, says: 'The name is missing' }, String(name));
  assert.deepEqual(store.tables, before);
  assert.equal((await ask('training-recipients/update', { method: 'PUT', body: { id: 18, status: 'inactive' } })).status, 200);
  assert.deepEqual([store.tables.training_recipients[0].name, store.tables.training_recipients[0].status], ['R10', 'inactive']);
});

test('a notification is read by its number, or all of them; a filter without a project is for all', async () => {
  const at = (body) => ask('notifications/mark-read', { method: 'PATCH', body });
  for (const body of [{ id: 19 }, { id: '19' }, { all: true }]) {
    twoProjects();
    assert.equal((await at(body)).status, 200, JSON.stringify(body));
    assert.equal(store.tables.notifications[0].isRead, true, JSON.stringify(body));
  }
  twoProjects();
  assert.deepEqual(await at({}), { status: 400, body: { error: 'Provide id or all: true' } });
  for (const id of ['made-up', -1, 2 ** 31, '19x', true]) assert.deepEqual(await at({ id }), { status: 400, says: `${N.notification} is missing, or isn't a number` }, String(id));
  assert.equal(store.tables.notifications[0].isRead, false);

  const names = async (projectId) => { const { status, says, body } = await ask('training-records/filter-options', { method: 'GET', query: { projectId } }); return status === 200 ? body.data.participants.map((one) => one.lastName ?? one.name) : says; };
  assert.deepEqual(await names('10'), await names(undefined));
  assert.equal((await names('10')).length, 1);
  assert.deepEqual([await names('999'), await names('made-up'), await names('10x')], [[], `${N.project} is missing, or isn't a number`, `${N.project} is missing, or isn't a number`]);
});

/** What these three keep, with one thing said differently */
const roomWith = async (body, before) => { twoProjects(); before?.(); const { status, body: answer, says } = await ask('rooms/[id]', { method: 'PUT', query: { id: '21' }, body: { name: 'New', ...body } }); const { name, capacity, trainingRecipientId } = store.tables.rooms[0]; return { status, says: says ?? answer.error, name, capacity, trainingRecipientId }; };
test('a room: how many it holds, and whose it is', async () => {
  const same = { name: 'Room 10', capacity: 5, trainingRecipientId: 18 };
  for (const [capacity, kept] of [[undefined, 5], [null, null], ['', null], ['0', null], [12, 12], ['12', 12], ['12.5', 12]]) assert.deepEqual(await roomWith({ capacity }), { status: 200, says: undefined, name: 'New', capacity: kept, trainingRecipientId: 18 }, String(capacity));
  for (const capacity of ['many', '12 people', [], {}, true]) assert.deepEqual(await roomWith({ capacity }), { status: 400, says: 'The capacity isn\'t a number', ...same }, JSON.stringify(capacity));
  assert.deepEqual(await roomWith({ capacity: 2 ** 31 }), { status: 400, says: 'The capacity is too large', ...same });
  const second = () => store.tables.training_recipients.push({ id: 28, name: 'Second', sub_organizationId: 1 });
  for (const trainingRecipientId of [28, '28']) assert.equal((await roomWith({ trainingRecipientId }, second)).trainingRecipientId, 28);
  // Without one the room stays where it is, and no other is looked for
  const noneLookedFor = () => { second(); store.db.training_recipients.findFirst = async () => { throw new Error('looked for another'); }; };
  for (const trainingRecipientId of [undefined, null, '']) assert.deepEqual([(await roomWith({ trainingRecipientId }, noneLookedFor)).status, store.tables.rooms[0].trainingRecipientId], [200, 18], String(trainingRecipientId));
  assert.equal((await roomWith({ trainingRecipientId: '18' })).status, 200);
  assert.deepEqual(await roomWith({ trainingRecipientId: 98 }), { status: 404, says: 'Something that was chosen isn\'t there any more. Reload the page and try again', ...same });
  assert.deepEqual(await roomWith({ trainingRecipientId: '18x' }), { status: 400, says: `${N.recipient} isn't a number`, ...same });
  for (const name of [undefined, null, '', '  ', 5]) assert.deepEqual(await roomWith({ name }), { status: 400, says: name === 5 ? 'The room\'s name can\'t be read' : 'The room\'s name is missing', ...same }, String(name));

  twoProjects();
  for (const [body, status, says] of [[{ name: 5, trainingRecipientId: 18 }, 400], [{ name: 'New', trainingRecipientId: 18, capacity: 'many' }, 400, 'The capacity isn\'t a number'], [{ name: 'New', trainingRecipientId: 98 }, 404]]) {
    const answer = await ask('rooms/index', { body });
    assert.deepEqual([answer.status, says ? answer.says : undefined], [status, says], JSON.stringify(body));
  }
  assert.equal(store.tables.rooms.length, 2);
});

test('a room as the screen sends it: a new one gets the usual words, and what isn\'t on the form stays', async () => {
  const form = { name: ' Blue room ', location: '', capacity: '', type: 'Virtual', roomType: 'Theatre', status: 'Maintenance', notes: '', trainingRecipientId: 18 };
  const kept = ({ name, location, capacity, type, roomType, status, equipment, notes, trainingRecipientId, isActive, createdBy, updatedBy }) => ({ name, location, capacity, type, roomType, status, equipment, notes, trainingRecipientId, isActive, createdBy, updatedBy });
  twoProjects();
  const made = await ask('rooms/index', { body: form });
  assert.equal(made.status, 201);
  const saved = { ...form, name: 'Blue room', location: null, capacity: null, notes: null, equipment: [], isActive: true, createdBy: 'user_a', updatedBy: undefined };
  assert.deepEqual(kept(store.tables.rooms.at(-1)), saved);
  assert.equal((await ask('rooms/index', { body: { ...form, type: '', roomType: '', status: '' } })).status, 201);
  const { type, roomType, status } = store.tables.rooms.at(-1);
  assert.deepEqual([type, roomType, status], ['Physical', 'Conference', 'Available']);

  const room = store.tables.rooms.find(({ name }) => name === 'Blue room');
  room.equipment = ['Projector'];
  const changed = await ask('rooms/[id]', { method: 'PUT', query: { id: String(room.id) }, body: { ...form, name: 'Green room', capacity: 12, location: 'Floor 2' } });
  assert.equal(changed.status, 200);
  assert.deepEqual(kept(store.tables.rooms.find(({ id }) => id === room.id)), { ...saved, name: 'Green room', capacity: 12, location: 'Floor 2', equipment: ['Projector'], updatedBy: 'user_a' });
  assert.deepEqual(await ask('rooms/[id]', { method: 'PUT', query: { id: String(room.id) }, body: { ...form, notes: 'x'.repeat(501) } }).then(({ status: code }) => code), 400);
});

test('an instructor\'s hourly rate', async () => {
  const at = async (hourlyRate) => { twoProjects(); store.tables.instructors[0].hourlyRate = 9; const { status, says } = await ask('instructors/updateInstructor', { method: 'PUT', body: { id: 20, hourlyRate } }); return [status, says, store.tables.instructors[0].hourlyRate]; };
  for (const [rate, kept] of [[undefined, 9], [null, null], ['', null], [0, null], ['25.5', 25.5], [30, 30]]) assert.deepEqual(await at(rate), [200, undefined, kept], String(rate));
  for (const rate of ['a lot', '25 dollars', [1], NaN]) assert.deepEqual(await at(rate), [400, 'The hourly rate isn\'t a number', 9], String(rate));
});

test('many people into a group, or out of all of them', async () => {
  const at = async (body) => { twoProjects(); store.tables.project_participants.push({ id: 25, projectId: 10, participantId: 'x', status: 'active' }); const { status, says, body: answer } = await ask('participants/bulk-assign-group', { body: { participantIds: [15, '25'], groupId: 13, projectId: 10, ...body } }); return [status, says ?? [answer.assignedCount, answer.removedCount], store.tables.group_participants.map((one) => `${one.groupId} ${one.participantId}`)]; };
  assert.deepEqual(await at({}), [200, [1, 0], ['13 15', '13 25']]);
  assert.deepEqual(await at({ groupId: null }), [200, [0, 1], []]);
  for (const [body, says] of [[{ groupId: undefined }, `${N.group} is missing, or isn't a number`], [{ participantIds: [] }, 'participantIds array is required and must not be empty'], [{ participantIds: '15' }, 'participantIds array is required and must not be empty'], ...[null, 'made-up', '15x', 2 ** 31].map((id) => [{ participantIds: [15, id] }, 'A participant\'s number is missing, or isn\'t a number'])]) assert.deepEqual(await at(body), [400, says, ['13 15']], JSON.stringify(body));
  for (const [body, says] of [[{ participantIds: [15, 95] }, 'Project participants not found: 95'], [{ groupId: 93 }, 'Group not found or does not belong to this project'], [{ projectId: 90 }, 'Project not found or not accessible']]) assert.deepEqual(await at(body), [404, says, ['13 15']], JSON.stringify(body));
});

test('a new event needs a title, a start and an end', async () => {
  const whole = { title: 'New', start: '2026-12-31T10:00:00.000Z', end: '2026-12-31T11:00:00.000Z', allDay: true };
  const at = (newEvent) => ask('calendar/db-create-event', { body: { projectId: 10, newEvent } });
  twoProjects();
  for (const newEvent of [undefined, null, 'New']) assert.deepEqual(await at(newEvent), { status: 400, says: 'The event is missing' });
  for (const title of [undefined, null, 5]) assert.deepEqual(await at({ ...whole, title }), { status: 400, says: 'The title is missing' });
  for (const [part, says] of [['start', 'The start'], ['end', 'The end']]) for (const value of [undefined, null, '', 'soon']) assert.deepEqual(await at({ ...whole, [part]: value }), { status: 400, says: `${says} is missing, or can't be read` });
  assert.equal(store.tables.events.length, 2);
  for (const [given, kept] of [[true, true], [false, false], [undefined, false], ['true', false]]) {
    twoProjects();
    assert.equal((await at({ ...whole, allDay: given })).status, 200);
    const { title, start, end, allDay, projectId } = store.tables.events.at(-1);
    assert.deepEqual([title, start, end, allDay, projectId], ['New', new Date(whole.start), new Date(whole.end), kept, 10], String(given));
  }
});

test('the address to sign out at needs a session', async () => {
  const at = (cookies) => ask('auth/signout-url', { method: 'GET', cookies });
  assert.deepEqual(await at({}), { status: 400, says: 'You aren\'t signed in, so there is nothing to sign out of' });
  const { status, body } = await at({ workos_session_id: 'session_1' });
  assert.deepEqual([status, new URL(body.url).searchParams.get('session_id')], [200, 'session_1']);
});

test('the helpers', () => {
  const kind = (f, ...value) => { try { return f(...value, 'It'); } catch (error) { return error.message; } };
  assert.deepEqual([kind(requireList, [null, 1]), kind(requireList, undefined)], [[null, 1], 'It is missing']);
  assert.deepEqual([kind(requireRecords, [{}]), kind(requireRecords, [{}, null]), kind(requireRecords, 'x')], [[{}], 'It can\'t be read', 'It is missing']);
  assert.deepEqual([kind(requireId, 7), kind(requireId, '7'), kind(requireId, 'abc')], [7, 7, 'It is missing, or isn\'t a number']);
  assert.deepEqual([kind(requireId, 2 ** 31 - 1), kind(requireId, 2 ** 31)], [2147483647, 'It is missing, or isn\'t a number']);
  for (const [given, kept] of [['2026-12-31', '2026-12-31T00:00:00.000Z'], ['2028-02-29', '2028-02-29T00:00:00.000Z'], ['2026-12-31T10:00:00.000Z', '2026-12-31T10:00:00.000Z'], ['2026-12-31T10:00:00-05:00', '2026-12-31T15:00:00.000Z'], ['2026-12-31T23:30-05:00', '2027-01-01T04:30:00.000Z']]) assert.deepEqual(kind(requireDate, given), new Date(kept), given);
  for (const value of [undefined, null, '', 'x', '0', 0, 5, true, {}, ['2026-12-31'], new Date(), '2026', '2026-1-1', '2025-02-30', '2027-02-29', '2025-02-30T10:00:00Z', '2026-13-01', '2026-12-31T25:00:00Z', '2026-12-31T10:00:00', '2026-12-31 10:00', '99999-01-01', '0001-01-01', '1999-12-31', '2100-01-01', ' 2026-12-31', '2026-12-31x']) assert.equal(kind(requireDate, value), 'It is missing, or can\'t be read', String(value));
  assert.deepEqual([kind(readAmount, '-2.5'), kind(readAmount, 0), kind(readAmount, ''), kind(readAmount, 'x'), kind(readAmount, Infinity)], [-2.5, 0, null, 'It isn\'t a number', 'It isn\'t a number']);
});
