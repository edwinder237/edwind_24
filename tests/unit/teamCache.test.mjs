// Run with: node --test tests/unit/teamCache.test.mjs
// My team's instructors in the shared cache (store/api/teamApi.js), on the real store. A saved change asks the
// list again; a change to an instructor also asks again, where open, the projects' agendas that show them, at once
// instead of after a minute. A refusal asks nothing again and shows its own words. Only stand-ins answer here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let refuse = null;
let sent = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  sent.push(`${method} ${name}${url.search}`);
  if (refuse?.name === name) { const { status, body } = refuse; refuse = null; return Response.json(body, { status }); }
  if (name === 'instructors/fetchInstructors') return Response.json([{ id: 1501, firstName: 'Jordan', lastName: 'Blake' }]);
  if (name === 'projects/fetchProjectAgenda') return Response.json({ success: true, data: { events: [], instructors: [] } });
  return Response.json({ success: true });
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('my team', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const team = await load('store/api/teamApi.js');
  const { refusalOf } = await load('store/api/organizationApi.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const api = team.teamApi.endpoints;
  const open = async () => {
    store.dispatch(projectApi.util.resetApiState());
    const held = [api.getTeamInstructors.initiate(), projectApi.endpoints.getProjectAgenda.initiate(1301), projectApi.endpoints.getProjectAgenda.initiate(1302)].map((one) => store.dispatch(one));
    await rest();
    sent = [];
    return held;
  };
  // What is read again: the list (GET) and the agendas (asked with a POST)
  const askedAgain = () => sent.filter((call) => call.startsWith('GET ') || call.startsWith('POST projects/fetchProjectAgenda')).map((call) => call.split(' ')[1].split('?')[0]).sort();

  await t.test('each saved change asks again what shows it', async () => {
    for (const [change, question, again] of [
      ['added', () => api.createInstructor.initiate({ firstName: 'Riley', lastName: 'Stone', email: 'riley@example.test' }), ['instructors/fetchInstructors']],
      ['edited', () => api.updateInstructor.initiate({ id: 1501, firstName: 'Jordan-Lee' }), ['instructors/fetchInstructors', 'projects/fetchProjectAgenda', 'projects/fetchProjectAgenda']],
      ['switched off', () => api.updateInstructor.initiate({ id: 1501, status: 'inactive' }), ['instructors/fetchInstructors', 'projects/fetchProjectAgenda', 'projects/fetchProjectAgenda']],
      ['deleted', () => api.deleteInstructor.initiate(1501), ['instructors/fetchInstructors', 'projects/fetchProjectAgenda', 'projects/fetchProjectAgenda']]
    ]) {
      const held = await open();
      await store.dispatch(question()).unwrap();
      await rest();
      assert.deepEqual(askedAgain(), again, change);
      held.forEach((one) => one.unsubscribe());
    }
  });

  await t.test('a delete names the instructor in its question', async () => {
    await open();
    await store.dispatch(api.deleteInstructor.initiate(1501)).unwrap();
    assert.equal(sent[0], 'DELETE instructors/deleteInstructor?id=1501');
  });

  await t.test('a refusal: its own words, and nothing asked again', async () => {
    const held = await open();
    refuse = { name: 'instructors/deleteInstructor', status: 409, body: { error: 'Made-up refusal: teaches in a project' } };
    const { error } = await store.dispatch(api.deleteInstructor.initiate(1501));
    await rest();
    assert.equal(refusalOf(error, 'Failed to delete instructor'), 'Made-up refusal: teaches in a project');
    assert.deepEqual(askedAgain(), []);
    held.forEach((one) => one.unsubscribe());
  });
});
