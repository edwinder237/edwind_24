// Run with: node --test tests/unit/requestFields.test.mjs
// A request without what a route needs gets a 400 with a sentence that says what is missing. A complete
// one gets the answer it always got. Through the real handler, with an in-memory database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'made-up'; // not a real one, and nothing leaves this machine
globalThis.fetch = async (url) => { throw new Error(`no test reaches the network: ${url}`); };

let store;
useAsSharedClient(() => store);
const { requireId, requireList, requireRecords } = await import('../../src/lib/api/requestFields.js');

/** What a route answers, or what it threw: the shared handler makes that answer of it */
async function ask(name, { method = 'POST', body = {}, cookies = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${name}.js`);
  const res = makeRes();
  try {
    await route[method]({ method, body, cookies, query: {}, headers: {}, orgContext: { subOrganizationIds: [1], userId: 'user_a' } }, res);
    return { status: res.statusCode, body: res.body };
  } catch (error) {
    if (!error.statusCode) throw error; // that would be a 500
    return { status: error.statusCode, says: error.message };
  }
}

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
  for (const value of [undefined, null, '', 'made-up', '501x', 0, -1, 1.5, [501], { id: 501 }]) {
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

test('the address to sign out at needs a session', async () => {
  const at = (cookies) => ask('auth/signout-url', { method: 'GET', cookies });
  assert.deepEqual(await at({}), { status: 400, says: 'You aren\'t signed in, so there is nothing to sign out of' });
  const { status, body } = await at({ workos_session_id: 'session_1' });
  assert.deepEqual([status, new URL(body.url).searchParams.get('session_id')], [200, 'session_1']);
});

test('the three helpers', () => {
  const kind = (f, ...value) => { try { return f(...value, 'It'); } catch (error) { return error.message; } };
  assert.deepEqual([kind(requireList, [null, 1]), kind(requireList, undefined)], [[null, 1], 'It is missing']);
  assert.deepEqual([kind(requireRecords, [{}]), kind(requireRecords, [{}, null]), kind(requireRecords, 'x')], [[{}], 'It can\'t be read', 'It is missing']);
  assert.deepEqual([kind(requireId, 7), kind(requireId, '7'), kind(requireId, 'abc')], [7, 7, 'It is missing, or isn\'t a number']);
});
