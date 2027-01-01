// Run with: node --test tests/unit/configurationCache.test.mjs
// The configuration page's four lists in the shared cache (store/api/configurationApi.js), on the real store:
// participant roles, rooms, tool templates and topics. A saved change asks its list again, and, at once instead of
// after a minute, the project answers that show it, for every project where they are open. A refusal asks nothing
// again and shows the route's own words. Only stand-ins answer here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let refuse = null;
let sent = [];
let bodies = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  sent.push(`${method} ${name}${url.search}`);
  if (method !== 'GET' && !name.startsWith('projects/')) bodies.push(await request.clone().text());
  if (refuse?.name === name) { const { status, body } = refuse; refuse = null; return Response.json(body, { status }); }
  if (name === 'projects/fetchProjectAgenda') return Response.json({ success: true, data: { events: [], instructors: [] } });
  if (name === 'projects/fetchProjectSettings') return Response.json({ success: true, data: {} });
  if (name === 'projects/fetchParticipantsDetails') return Response.json([]);
  if (method === 'GET') return Response.json([{ id: 1701, title: 'Made-up', name: 'Made-up' }]);
  return Response.json({ success: true });
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

const PROJECTS = [1301, 1302];
const AGENDAS = PROJECTS.map(() => 'projects/fetchProjectAgenda');
const SETTINGS = PROJECTS.map(() => 'projects/fetchProjectSettings');
const PARTICIPANTS = PROJECTS.map(() => 'projects/fetchParticipantsDetails');
const ROLE_CHOICES = PROJECTS.map(() => 'projects/available-roles');

test('the configuration lists', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { configurationApi } = await load('store/api/configurationApi.js');
  const { refusalOf } = await load('store/api/organizationApi.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const api = configurationApi.endpoints;
  const project = projectApi.endpoints;

  // Every list of the page, and three answers of two projects, held open as on a screen
  const open = async () => {
    store.dispatch(projectApi.util.resetApiState());
    const held = [
      api.getParticipantRoles.initiate(),
      api.getRooms.initiate(),
      api.getRoomTrainingRecipients.initiate(),
      api.getOrganizationTools.initiate(),
      api.getTopics.initiate(),
      ...PROJECTS.flatMap((id) => [project.getProjectAgenda.initiate(id), project.getProjectSettings.initiate(id), project.getProjectParticipants.initiate(id), project.getAvailableRoles.initiate(id)])
    ].map((one) => store.dispatch(one));
    await rest();
    sent = [];
    bodies = [];
    return held;
  };
  // What is read again: the lists (GET) and the project answers (asked with a POST)
  const askedAgain = () => sent.filter((call) => call.startsWith('GET ') || call.startsWith('POST projects/fetch')).map((call) => call.split(' ')[1].split('?')[0]).sort();

  // A project's role choices follow a role change too
  const ROLE = ['participant-roles', ...AGENDAS, ...PARTICIPANTS, ...ROLE_CHOICES].sort();
  const ROOM = ['rooms', ...AGENDAS, ...SETTINGS].sort();
  const TOOL = ['organization-tools', ...PARTICIPANTS].sort();
  const TOPIC = ['topics', ...SETTINGS].sort();
  const changes = [
    ['a role added', () => api.createParticipantRole.initiate({ title: 'Team Lead', description: null }), 'POST participant-roles', ROLE],
    ['a role edited', () => api.updateParticipantRole.initiate({ id: 1701, body: { title: 'Team Lead', description: null } }), 'PUT participant-roles/1701', ROLE],
    ['a role deleted', () => api.deleteParticipantRole.initiate(1701), 'DELETE participant-roles/1701', ROLE],
    ['a room added', () => api.createRoom.initiate({ name: 'Made-up room', trainingRecipientId: 1601 }), 'POST rooms', ROOM],
    ['a room edited', () => api.updateRoom.initiate({ id: 1701, body: { name: 'Made-up room' } }), 'PUT rooms/1701', ROOM],
    ['a room deleted', () => api.deleteRoom.initiate(1701), 'DELETE rooms/1701', ROOM],
    ['a tool added', () => api.createOrganizationTool.initiate({ name: 'Made-up tool' }), 'POST organization-tools', TOOL],
    ['a tool edited', () => api.updateOrganizationTool.initiate({ id: 1701, body: { name: 'Made-up tool' } }), 'PUT organization-tools/1701', TOOL],
    ['a tool deleted', () => api.deleteOrganizationTool.initiate(1701), 'DELETE organization-tools/1701', TOOL],
    ['a topic added', () => api.createTopic.initiate({ title: 'MADE-UP', description: '', color: '', icon: '' }), 'POST topics', TOPIC],
    ['a topic edited', () => api.updateTopic.initiate({ id: 1701, body: { title: 'MADE-UP' } }), 'PUT topics/1701', TOPIC],
    ['a topic deleted', () => api.deleteTopic.initiate(1701), 'DELETE topics/1701', TOPIC]
  ];

  await t.test('each saved change is sent as its route accepts it, and asks again what shows it', async () => {
    for (const [change, question, call, again] of changes) {
      const held = await open();
      await store.dispatch(question()).unwrap();
      await rest();
      assert.equal(sent[0], call, change);
      assert.deepEqual(askedAgain(), again, change);
      held.forEach((one) => one.unsubscribe());
    }
  });

  await t.test('a change sends the body the tab sends, as it is', async () => {
    const held = await open();
    // A room's note: the whole room, its ID included, with the new note
    const room = { id: 1701, name: 'Made-up room', notes: 'New note', training_recipient: { name: 'Made-up' } };
    await store.dispatch(api.updateRoom.initiate({ id: 1701, body: room })).unwrap();
    assert.deepEqual(JSON.parse(bodies[0]), room);
    await store.dispatch(api.createParticipantRole.initiate({ title: 'Team Lead', description: null })).unwrap();
    assert.deepEqual(JSON.parse(bodies[1]), { title: 'Team Lead', description: null });
    await rest();
    held.forEach((one) => one.unsubscribe());
  });

  await t.test('a refusal: its own words, and nothing asked again', async () => {
    for (const [change, question, call] of changes) {
      const held = await open();
      refuse = { name: call.split(' ')[1], status: 409, body: { error: `Made-up refusal: ${change}` } };
      const { error } = await store.dispatch(question());
      await rest();
      assert.equal(refusalOf(error, 'Failed to save'), `Made-up refusal: ${change}`, change);
      assert.deepEqual(askedAgain(), [], change);
      held.forEach((one) => one.unsubscribe());
    }
  });

  await t.test('an unexpected failure on the server shows the tab\'s general sentence', async () => {
    const held = await open();
    refuse = { name: 'topics/1701', status: 500, body: { error: 'Made-up inner failure', code: 'INTERNAL_ERROR' } };
    const { error } = await store.dispatch(api.deleteTopic.initiate(1701));
    await rest();
    assert.equal(refusalOf(error, 'Failed to delete topic'), 'Failed to delete topic');
    assert.deepEqual(askedAgain(), []);
    held.forEach((one) => one.unsubscribe());
  });
});
