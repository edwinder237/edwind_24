// Run with: node --test tests/unit/sessionChanges.test.mjs
// What a tab holds about one person in one organisation goes once that changes (store/sessionWatch.js).
// In the tab itself: another person, organisation or sub-organisation empties the shared caches and loads the
// tab again, as a switch does; nobody signed in empties them. The same person asked for again (a token
// refresh), the profile answer and a first organisation (onboarding) change nothing.
// In another tab: a switch or a sign-out leaves a mark; each other tab asks who is signed in and loads again
// only if that changed. A tab where nothing changed keeps everything, and no tab ever leaves a mark in
// answer to one, so two tabs can't set each other off. The real store and hooks run here; only the network,
// the page loading again and the other tab are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let asked = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  asked.push(new URL(request.url ?? request, 'http://made-up.test').pathname);
  return Response.json([{ id: 1, title: 'Made-up course' }]);
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

const person = (changes = {}) => ({ id: 'person-1', organizationId: 'org-1', sub_organizationId: 11, name: 'Made-up Person', ...changes });

test('what a tab holds goes when the person or the organisation changes', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { fetchUser, fetchUserProfile, clearUser } = await load('store/reducers/user.js');
  await load('store/api/courseApi.js'); // the course list, a question like any other
  const watch = await load('store/sessionWatch.js');
  const { whoAndWhere } = watch;
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const cached = () => Object.keys(store.getState().projectApi.queries).length;
  const signIn = (who) => store.dispatch(fetchUser.fulfilled(who, 'signed in'));

  await t.test('in this tab: the same person keeps the cache, another person or place empties it and loads again', async () => {
    let loads = 0;
    globalThis.window = { location: { reload: () => { loads += 1; } } };
    const ask = async () => {
      store.dispatch(projectApi.endpoints.getCourses.initiate(undefined, { forceRefetch: true }));
      await rest();
      assert.equal(cached(), 1);
    };
    signIn(person());
    await ask();

    signIn(person({ name: 'Made-up Person, refreshed token', permissions: ['made-up'] }));
    store.dispatch(fetchUserProfile.fulfilled({ ...person(), sub_organizationId: 99 }, 'profile'));
    assert.equal(cached(), 1, 'a token refresh of the same person, or the profile answer, empties nothing');
    assert.equal(loads, 0);

    for (const [change, who] of [
      ['another sub-organisation', person({ sub_organizationId: 12 })],
      ['another organisation', person({ organizationId: 'org-2', sub_organizationId: 21 })],
      ['another person', person({ id: 'person-2' })]
    ]) {
      await ask();
      loads = 0;
      signIn(who);
      assert.equal(cached(), 0, `${change} empties the cache`);
      assert.equal(loads, 1, `${change} loads the tab again`);
    }

    await ask();
    loads = 0;
    store.dispatch(fetchUser.rejected(null, 'signed out', undefined, { error: 'Made-up refusal' }));
    assert.equal(cached(), 0, 'nobody signed in: emptied');
    assert.equal(loads, 0, 'and the sign-in takes over, as today');

    await ask();
    signIn(person());
    assert.equal(cached(), 1, 'signing in where nobody was empties nothing');

    store.dispatch(clearUser());
    signIn(person({ id: 'person-3', organizationId: undefined, sub_organizationId: undefined }));
    await ask();
    signIn(person({ id: 'person-3' }));
    assert.equal(cached(), 1, 'a first organisation (onboarding) empties nothing');
    assert.equal(loads, 0, 'and loads nothing');
    delete globalThis.window;
  });

  await t.test('another tab: only a real change loads this one again, and no tab answers a mark with a mark', async () => {
    const listeners = new Set();
    const marks = [];
    globalThis.window = {
      addEventListener: (type, listener) => { if (type === 'storage') listeners.add(listener); },
      removeEventListener: (type, listener) => { listeners.delete(listener); },
      localStorage: { setItem: (key) => { marks.push(key); } }
    };
    const otherTab = (key = watch.CHANGED_KEY) => { for (const listener of listeners) listener({ key }); };

    let server = { status: 200, person: person() };
    let questions = 0;
    let loads = 0;
    let slow = null;
    const ask = async (url) => {
      questions += 1;
      assert.equal(url, '/api/user');
      if (slow) await slow.promise;
      if (server.status === 'no connection') throw new TypeError('Failed to fetch');
      return Response.json(server.person ?? { error: 'Made-up refusal' }, { status: server.status });
    };
    let shownHere = whoAndWhere(person());
    const tab = watch.listenToOtherTabs(() => shownHere, { ask, loadAgain: () => { loads += 1; } });
    signIn(person());
    const keep = store.dispatch(projectApi.endpoints.getCourses.initiate(undefined, { forceRefetch: true }));
    await rest();

    const after = async (answer, key) => {
      server = answer;
      questions = 0;
      loads = 0;
      otherTab(key);
      await rest();
      return { questions, loads };
    };
    assert.deepEqual(await after({ status: 200, person: person({ name: 'Made-up Person, refreshed token' }) }), { questions: 1, loads: 0 }, 'same person and place: nothing happens');
    assert.equal(cached(), 1, 'and nothing is emptied');
    assert.deepEqual(await after({ status: 200, person: person({ sub_organizationId: 12 }) }), { questions: 1, loads: 1 }, 'switched in the other tab: loads again');
    assert.deepEqual(await after({ status: 200, person: person({ organizationId: 'org-2' }) }), { questions: 1, loads: 1 }, 'other organisation: loads again');
    assert.deepEqual(await after({ status: 401, person: null }), { questions: 1, loads: 1 }, 'signed out in the other tab: loads again, to the sign-in');
    assert.deepEqual(await after({ status: 403, person: null }), { questions: 1, loads: 1 }, 'refused in the other tab: loads again');
    assert.deepEqual(await after({ status: 500, person: null }), { questions: 1, loads: 0 }, 'no clear answer: keeps what it shows');
    assert.deepEqual(await after({ status: 'no connection' }), { questions: 1, loads: 0 }, 'no connection: keeps what it shows');
    assert.deepEqual(await after({ status: 200, person: person() }, null), { questions: 1, loads: 0 }, 'storage cleared (the signed-out page) also asks');
    assert.deepEqual(await after({ status: 200, person: person() }, 'theme-config'), { questions: 0, loads: 0 }, 'any other key asks nothing');

    // Marks that arrive while asking: one more question once the answer is back, not one per mark
    slow = Promise.withResolvers();
    server = { status: 200, person: person() };
    questions = 0;
    otherTab(); otherTab(); otherTab();
    await rest();
    assert.equal(questions, 1);
    slow.resolve();
    slow = null;
    await rest();
    assert.equal(questions, 2);

    assert.deepEqual(marks, [], 'a tab never leaves a mark in answer to one');

    shownHere = null;
    assert.deepEqual(await after({ status: 200, person: person({ id: 'person-2' }) }), { questions: 0, loads: 0 }, 'a tab that shows nobody asks nothing');
    keep.unsubscribe();
    tab.stop();
    delete globalThis.window;
  });

  await t.test('a tab that switches or signs out leaves a new mark each time', () => {
    const marks = [];
    globalThis.window = { localStorage: { setItem: (key, value) => { marks.push([key, value]); } } };
    watch.tellOtherTabs();
    watch.tellOtherTabs();
    assert.equal(marks.length, 2);
    assert.ok(marks.every(([key]) => key === watch.CHANGED_KEY));
    assert.notEqual(marks[0][1], marks[1][1], 'each mark differs, so the other tabs hear each one');
    globalThis.window = { localStorage: { setItem: () => { throw new Error('Made-up full storage'); } } };
    assert.doesNotThrow(() => watch.tellOtherTabs(), 'storage refused: the switch goes on');
    delete globalThis.window;
  });
});
