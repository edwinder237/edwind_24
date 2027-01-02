// Run with: node --test tests/unit/askedAgainAfterChange.test.mjs
// What the shared cache (store/api/projectApi.js) asks again after a saved change, on the real store.
// 1. A question that a change names, and whose answer is still on its way when the change is saved, is asked
//    again once that answer is in: the screen ends with the value after the change.
// 2. A question the change does not name keeps its answer until its next refresh: a change must name every
//    question whose screen shows what it changed.
// 3. A saved change asks again what it names at once, also while another, slow question is on its way
//    (invalidationBehavior 'immediately'; the library's default waits for every running question first).
// Only the server is a stand-in; the questions are made-up ones on the real cache, with its real settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

// ---- the stand-in server: a value per name; a name can be held until let go
const server = { 'made-up/title': 'Before', 'made-up/agenda': 'Agenda before', 'made-up/slow': 'Slow answer' };
const held = new Map();
let asked = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url ?? request, 'http://made-up.test').pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  asked.push(`${method} ${name}`);
  // The value is read when the question arrives, as a database would, then the answer may be held
  const value = server[name];
  if (held.has(name)) await held.get(name).promise;
  if (method === 'POST') { const body = await request.clone().json(); server['made-up/title'] = body.title; server['made-up/agenda'] = `Agenda of ${body.title}`; return Response.json({ success: true }); }
  return Response.json({ value });
};
const hold = (name) => { let release; const promise = new Promise((done) => { release = done; }); held.set(name, { promise, release }); };
const letGo = (name) => { held.get(name)?.release(); held.delete(name); };
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('what a saved change asks again', async (t) => {
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  globalThis.window = globalThis;
  t.after(() => { store.dispatch(projectApi.util.resetApiState()); });
  const api = projectApi.injectEndpoints({
    endpoints: (builder) => ({
      madeUpTitle: builder.query({ query: () => 'made-up/title', providesTags: [{ type: 'Project', id: 7 }] }),
      madeUpAgenda: builder.query({ query: () => 'made-up/agenda', providesTags: [{ type: 'ProjectAgenda', id: 7 }] }),
      madeUpSlow: builder.query({ query: () => 'made-up/slow', providesTags: ['Checklist'] }),
      madeUpRename: builder.mutation({ query: (title) => ({ url: 'made-up/rename', method: 'POST', body: { title } }), invalidatesTags: [{ type: 'Project', id: 7 }] })
    }),
    overrideExisting: false
  });
  const shown = (endpoint) => api.endpoints[endpoint].select()(store.getState()).data?.value;
  const show = (endpoint) => store.dispatch(api.endpoints[endpoint].initiate());
  const reset = () => { store.dispatch(projectApi.util.resetApiState()); server['made-up/title'] = 'Before'; server['made-up/agenda'] = 'Agenda before'; asked = []; };

  await t.test('a named question on its way is asked again and ends with the value after the change', async () => {
    reset();
    hold('made-up/title');
    const screen = show('madeUpTitle'); // its answer will say "Before"
    await rest();
    await store.dispatch(api.endpoints.madeUpRename.initiate('After'));
    letGo('made-up/title');
    await rest();
    assert.equal(shown('madeUpTitle'), 'After');
    assert.equal(asked.filter((q) => q === 'GET made-up/title').length, 2, 'asked once more after its answer came in');
    screen.unsubscribe();
  });

  await t.test('a question the change does not name keeps its answer until its next refresh', async () => {
    reset();
    hold('made-up/agenda');
    const screen = show('madeUpAgenda');
    await rest();
    await store.dispatch(api.endpoints.madeUpRename.initiate('After'));
    letGo('made-up/agenda');
    await rest();
    assert.equal(shown('madeUpAgenda'), 'Agenda before', 'not named: the answer from before the change stays');
    assert.equal(asked.filter((q) => q === 'GET made-up/agenda').length, 1);
    screen.unsubscribe();
  });

  await t.test('a change asks again what it names at once, while another, slow question is on its way', async () => {
    reset();
    const title = show('madeUpTitle');
    await rest();
    hold('made-up/slow');
    const slow = show('madeUpSlow'); // on another part of the screen, and slow
    await rest();
    asked = [];
    try {
      await store.dispatch(api.endpoints.madeUpRename.initiate('After'));
      await rest();
      assert.deepEqual(asked, ['POST made-up/rename', 'GET made-up/title'], 'asked again without waiting for the slow answer');
      assert.equal(shown('madeUpTitle'), 'After');
    } finally {
      letGo('made-up/slow');
      await rest();
    }
    title.unsubscribe();
    slow.unsubscribe();
  });
});
