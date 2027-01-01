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

    // The database briefly away: the server answers who, without where. Nothing changes, then or after
    signIn(person({ dbUnavailable: true, organizationId: undefined, sub_organizationId: undefined }));
    assert.equal(cached(), 1, 'an answer without its database empties nothing');
    signIn(person());
    assert.equal(cached(), 1, 'nor does the whole answer after it');
    assert.equal(loads, 0, 'and nothing loads again');

    // No answer at all is not a sign-out either: nothing is emptied
    store.dispatch(fetchUser.rejected(null, 'no answer', undefined, { error: 'Failed to fetch user', status: 500, unanswered: true }));
    assert.equal(cached(), 1, 'no answer empties nothing');
    signIn(person());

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
    let isHeld = false;
    const waits = []; // asked again after no answer: kept here, run by the next test
    const tab = watch.listenToOtherTabs(() => shownHere, { isHeld: () => isHeld, ask, loadAgain: () => { loads += 1; }, wait: (ms) => { waits.push(ms); } });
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
    isHeld = true;
    assert.deepEqual(await after({ status: 401, person: null }), { questions: 1, loads: 0 }, 'the time is over, and a window asks to sign in again: the page under it stays');
    assert.deepEqual(await after({ status: 403, person: null }), { questions: 1, loads: 1 }, 'switched off: loads again all the same');
    assert.deepEqual(await after({ status: 200, person: person({ organizationId: 'org-2' }) }), { questions: 1, loads: 1 }, 'somewhere else: too');
    isHeld = false;
    assert.deepEqual(await after({ status: 500, person: null }), { questions: 1, loads: 0 }, 'no clear answer: keeps what it shows');
    assert.deepEqual(await after({ status: 'no connection' }), { questions: 1, loads: 0 }, 'no connection: keeps what it shows');
    assert.deepEqual(await after({ status: 200, person: person() }, null), { questions: 1, loads: 0 }, 'storage cleared (the signed-out page) also asks');
    assert.deepEqual(await after({ status: 200, person: person() }, 'theme-config'), { questions: 0, loads: 0 }, 'any other key asks nothing');
    assert.deepEqual(await after({ status: 200, person: { name: 'No id' } }), { questions: 1, loads: 0 }, 'an answer that is not a person: no answer, keeps what it shows');
    assert.deepEqual(await after({ status: 200, person: person({ dbUnavailable: true, organizationId: undefined, sub_organizationId: undefined }) }), { questions: 1, loads: 0 }, 'an answer without its database: no answer, keeps what it shows');
    assert.deepEqual(waits, [2000, 5000, 2000, 5000], 'each time no answer came, asked again after a moment; an answer in between starts the count again');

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

  await t.test('another tab with no answer asks again a few times; a tab coming into view asks, not too often', async () => {
    const listeners = new Map();
    const document = { visibilityState: 'visible', addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener: (type) => listeners.delete(type) };
    const used = new Map();
    globalThis.window = { addEventListener: (type, listener) => used.set(type, listener), removeEventListener: (type) => used.delete(type), document };
    let answers = [];
    let questions = 0;
    let loads = 0;
    const waiting = [];
    const ask = async () => {
      questions += 1;
      const next = answers.shift() ?? 200;
      if (next === 'no connection') throw new TypeError('Failed to fetch');
      return Response.json(next === 200 ? person() : { error: 'Made-up' }, { status: next });
    };
    const tab = watch.listenToOtherTabs(() => whoAndWhere(person()), { ask, loadAgain: () => { loads += 1; }, wait: (ms, then) => waiting.push([ms, then]) });
    const runWaiting = async () => { const [ms, then] = waiting.shift(); then(); await rest(); return ms; };

    // Four tries without an answer, then it stops until the next mark or visit
    answers = [500, 'no connection', 500, 500];
    await tab.check(); await rest();
    assert.deepEqual([await runWaiting(), await runWaiting(), await runWaiting()], [2000, 5000, 15000]);
    assert.equal(questions, 4);
    assert.equal(waiting.length, 0, 'no fifth try by itself');
    assert.equal(loads, 0, 'no answer: keeps what it shows');
    // An answer resets the count
    answers = [200, 500];
    await tab.check(); await rest();
    await tab.check(); await rest();
    assert.deepEqual(waiting.map(([ms]) => ms), [2000]);
    waiting.length = 0;

    // Coming into view: asks once, then not again within the half minute
    questions = 0;
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60000 });
    listeners.get('visibilitychange')(); await rest();
    listeners.get('visibilitychange')(); await rest();
    assert.equal(questions, 1, 'once');
    document.visibilityState = 'hidden';
    t.mock.timers.tick(watch.ASKING.visibleAtMostEvery);
    listeners.get('visibilitychange')(); await rest();
    assert.equal(questions, 1, 'not when it goes out of view');
    document.visibilityState = 'visible';
    listeners.get('visibilitychange')(); await rest();
    assert.equal(questions, 2, 'again after the half minute');
    t.mock.timers.reset();
    tab.stop();
    assert.equal(listeners.size, 0, 'stopping takes the listener away');
    delete globalThis.window;
  });

  await t.test('every place that switches or signs out leaves the mark before the page loads again', () => {
    const { readFileSync } = require('node:fs');
    const source = (file) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
    for (const [file, then] of [
      ['layout/MainLayout/Header/HeaderContent/OrganizationSwitcher.js', 'window.location.href = window.location.href;'],
      ['layout/MainLayout/Header/HeaderContent/Profile/index.js', 'window.location.href = window.location.href;'],
      ['pages/subscription-inactive.js', "window.location.href = '/projects';"],
      ['pages/auth/post-logout.js', 'const timeout = setTimeout']
    ]) {
      const text = source(file);
      assert.match(text, /import \{ tellOtherTabs \} from 'store\/sessionWatch';/, file);
      const marked = text.indexOf('tellOtherTabs(');
      assert.ok(marked > 0 && text.indexOf(then, marked) > marked, `${file}: the mark comes before the page loads again`);
    }
    // The finished checkout counts for its own organisation only
    const guard = source('components/AuthGuard.js');
    assert.match(guard, /sessionStorage\.setItem\('checkout_completed', String\(user\.organizationId\)\)/);
    assert.match(guard, /sessionStorage\.getItem\('checkout_completed'\) === String\(user\.organizationId\)/);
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

  await t.test('after no answer, a tab asks again when it is looked at or used, one question at a time, with a pause', async () => {
    const used = new Map();
    globalThis.window = { addEventListener: (type, listener) => used.set(type, listener), removeEventListener: (type) => used.delete(type), document: { addEventListener() {}, removeEventListener() {} } };
    let answers = [];
    let questions = 0;
    let loads = 0;
    const ask = async () => {
      questions += 1;
      const next = answers.shift() ?? 200;
      if (next === 'no connection') throw new TypeError('Failed to fetch');
      if (next === 'page') return new Response('<html>Made-up sign-in page</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return Response.json(next.id ? next : person(), { status: 200 });
    };
    const tab = watch.listenToOtherTabs(() => whoAndWhere(person()), { ask, loadAgain: () => { loads += 1; }, wait: () => {} });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const use = async (type = 'pointerdown') => { used.get(type)(); await rest(); };

    answers = ['page'];
    await tab.check(); await rest();
    assert.equal(loads, 0, 'a page of the host in place of a person: no answer, nothing loads');
    questions = 0;
    await use();
    assert.equal(questions, 0, 'not at once: a pause between questions');
    t.mock.timers.tick(watch.ASKING.whenUsedAtMostEvery);
    answers = [person({ id: 'person-2' })];
    await use('keydown');
    await use('focus');
    assert.equal(questions, 1, 'used: asks once');
    assert.equal(loads, 1, 'somebody else signed in since: loads again');

    // Once answered, using the tab asks nothing
    answers = [person()];
    t.mock.timers.tick(watch.ASKING.whenUsedAtMostEvery);
    await tab.check(); await rest();
    questions = 0;
    t.mock.timers.tick(watch.ASKING.whenUsedAtMostEvery);
    await use(); await use('focus');
    assert.equal(questions, 0, 'an answered tab asks nothing when used');
    t.mock.timers.reset();
    tab.stop();
    assert.equal(used.size, 0, 'stopping takes the listeners away');
    delete globalThis.window;
  });

  await t.test('using a tab while it is already asking adds no question, and doesn\'t lengthen the pause', async () => {
    const used = new Map();
    globalThis.window = { addEventListener: (type, listener) => used.set(type, listener), removeEventListener: (type) => used.delete(type), document: { addEventListener() {}, removeEventListener() {} } };
    let questions = 0;
    let release = null;
    const ask = async () => {
      questions += 1;
      if (release === 'hold') await new Promise((done) => { release = done; });
      throw new TypeError('Failed to fetch');
    };
    const tab = watch.listenToOtherTabs(() => whoAndWhere(person()), { ask, loadAgain: () => {}, wait: () => {} });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const use = async () => { used.get('pointerdown')(); await rest(); };

    await tab.check(); await rest();
    assert.equal(questions, 1, 'no answer');
    // Another tab's mark starts a question that takes its time; meanwhile the person uses this tab
    release = 'hold';
    const slow = tab.check();
    await rest();
    t.mock.timers.tick(watch.ASKING.whenUsedAtMostEvery);
    await use(); await use();
    release(); await slow; await rest();
    assert.equal(questions, 2, 'used while asking: no question is added');
    // The pause is still the first one: the question that was running was not asked because of use
    t.mock.timers.tick(watch.ASKING.whenUsedAtMostEvery);
    await use();
    assert.equal(questions, 3, 'used after the first pause: asks');
    t.mock.timers.reset();
    tab.stop();
    delete globalThis.window;
  });

  await t.test('the first sign-in after a sign-out in this browser tells the other tabs', async () => {
    const stored = new Map();
    const marks = [];
    globalThis.window = { localStorage: {
      setItem: (key, value) => { stored.set(key, value); if (key === watch.CHANGED_KEY) marks.push(value); },
      getItem: (key) => stored.get(key) ?? null,
      removeItem: (key) => { stored.delete(key); }
    } };
    watch.tellOtherTabs({ signedOut: true });
    assert.equal(marks.length, 1, 'the sign-out leaves its mark');
    assert.equal(stored.get(watch.SIGNED_OUT_KEY), '1');
    const sessionWatch = watch.createSessionWatch({ loadAgain: () => {} });
    const run = sessionWatch.middleware({ dispatch: () => {} })(() => {});
    run(fetchUser.fulfilled(person({ id: 'person-2' }), 'signed in'));
    assert.equal(marks.length, 2, 'the next sign-in leaves one too');
    assert.equal(stored.has(watch.SIGNED_OUT_KEY), false, 'once');
    run(fetchUser.fulfilled(person({ id: 'person-2', name: 'refreshed' }), 'refreshed'));
    const other = watch.createSessionWatch({ loadAgain: () => {} }).middleware({ dispatch: () => {} })(() => {});
    other(fetchUser.fulfilled(person(), 'another page load'));
    assert.equal(marks.length, 2, 'a normal page load leaves no mark');
    delete globalThis.window;
  });

  await t.test('while the service stays away, a tab in use asks less and less often, at most once a minute', async () => {
    const used = new Map();
    globalThis.window = { addEventListener: (type, listener) => used.set(type, listener), removeEventListener: (type) => used.delete(type), document: { addEventListener() {}, removeEventListener() {} } };
    let questions = 0;
    let down = true;
    const ask = async () => { questions += 1; if (down) throw new TypeError('Failed to fetch'); return Response.json(person()); };
    const tab = watch.listenToOtherTabs(() => whoAndWhere(person()), { ask, loadAgain: () => {}, wait: () => {} });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    await tab.check(); await rest();
    // Used every second: the seconds between questions
    const spacing = [];
    let last = Date.now();
    for (let second = 0; second < 300; second += 1) {
      t.mock.timers.tick(1000);
      const before = questions;
      used.get('pointerdown')(); await rest();
      if (questions > before) { spacing.push((Date.now() - last) / 1000); last = Date.now(); }
    }
    assert.deepEqual(spacing.slice(0, 6), [10, 20, 40, 60, 60, 60]);
    // An answer: back to 10 seconds the next time the service goes away
    down = false;
    t.mock.timers.tick(60000); used.get('pointerdown')(); await rest();
    down = true;
    await tab.check(); await rest();
    const before = questions;
    t.mock.timers.tick(10000); used.get('pointerdown')(); await rest();
    assert.equal(questions, before + 1, 'after an answer the pause starts again at 10 seconds');
    t.mock.timers.reset();
    tab.stop();

    // After a mark, the automatic tries (2, 5, 15 s) don't count: the first question from use is 10 s later
    const waiting = [];
    const marked = watch.listenToOtherTabs(() => whoAndWhere(person()), { ask, loadAgain: () => {}, wait: (ms, then) => waiting.push(then) });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    await marked.check(); await rest();
    while (waiting.length) { waiting.shift()(); await rest(); }
    const afterTries = questions;
    const gaps = [];
    let at = Date.now();
    for (let second = 0; second < 80; second += 1) {
      t.mock.timers.tick(1000);
      const count = questions;
      used.get('pointerdown')(); await rest();
      if (questions > count) { gaps.push((Date.now() - at) / 1000); at = Date.now(); }
    }
    assert.equal(afterTries > 1, true, 'the automatic tries ran');
    assert.deepEqual(gaps.slice(0, 3), [10, 20, 40], 'then 10, 20, 40 seconds when used');
    t.mock.timers.reset();
    marked.stop();
    delete globalThis.window;
  });
});
