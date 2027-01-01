// Run with: node --test tests/unit/signInTime.test.mjs
// The page's clock for the end of a sign-in (utils/signInTime.js). Time, the server and the tabs are made up.
import test from 'node:test';
import assert from 'node:assert/strict';

const { createSignInTime, ASKED_AGAIN, ASKED_AT_LEAST, ENDS_KEY, noteFailure, WARNED } = await import('../../src/utils/signInTime.js');

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SAM = { id: 'sam', organizationId: 'one', sub_organizationId: 1 };
const settle = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };

/** The server as the page sees it: `endsAt` by the real clock, and who is signed in */
let server;
let asked;
let storage;
let tabs;
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e12 });
  server = { status: null, unused: 30 * MINUTE, usedAt: Date.now(), longestAt: Infinity, person: SAM };
  [asked, storage, tabs] = [[], {}, []];
});
test.afterEach(() => { delete globalThis.window; });

const answer = (status, body) => ({ status, ok: status < 300, json: async () => body });
const ask = async (...question) => {
  const said = await answerTo(...question);
  await (server.late?.[question[0]] ?? server.late);
  return said;
};
const answerTo = async (url, { method = 'GET' } = {}) => {
  asked.push(`${method} ${url}`);
  await server.slow;
  if (server.status === 'none') throw new Error('no network');
  if (server.status || server.busy === url) return answer(server.status ?? 503, { error: 'x' });
  const endsAt = () => Math.min(server.usedAt + server.unused, server.longestAt);
  if (!server.person || Date.now() >= endsAt()) { server.person = null; return answer(401, { error: 'x' }); }
  if (url === '/api/user') return answer(200, server.person);
  if (method === 'POST') server.usedAt = Date.now();
  return answer(200, { endsIn: Math.ceil((endsAt() - Date.now()) / 1000), isLongest: endsAt() === server.longestAt, signIn: `of ${server.person.id}` });
};

/** A tab of one browser. What one writes into the storage, the others hear */
function tab(person = SAM) {
  const one = { heard: {}, loads: 0, isVisible: true };
  const on = (name, listener) => { (one.heard[name] ??= []).push(listener); };
  const window = {
    addEventListener: on,
    location: { href: 'https://app.test/projects/1', origin: 'https://app.test' },
    dispatchEvent: (event) => one.fire(event.type, event),
    fetch: (...args) => one.answers(...args),
    document: { addEventListener: on, get visibilityState() { return one.isVisible ? 'visible' : 'hidden'; } },
    localStorage: { setItem: (key, value) => { storage[key] = value; for (const other of tabs) if (other !== one) other.fire('storage', { key, newValue: value }); } }
  };
  const inside = (work) => (...args) => { const before = globalThis.window; globalThis.window = window; try { return work(...args); } finally { globalThis.window = before; } };
  one.fire = inside((name, event = {}) => { for (const listener of one.heard[name] ?? []) listener(event); });
  one.time = createSignInTime({ isShown: (now) => (now.dbUnavailable ? null : now.id === person.id && now.organizationId === person.organizationId), ask, loadAgain: () => { one.loads += 1; } });
  inside(one.time.listen)();
  globalThis.window = window; // the last one is where this test looks
  tabs.push(one);
  one.time.start();
  one.phase = () => one.time.now().phase;
  return one;
}
/** Time goes by, second by second, as for a computer that is awake */
const pass = async (t, ms) => { for (let gone = 0; gone < ms; gone += SECOND) { t.mock.timers.tick(SECOND); await settle(); } };
/** The lid was closed: no timer ran, and then all that are due come at once */
const sleep = async (t, ms) => { t.mock.timers.setTime(Date.now() + ms); t.mock.timers.tick(1); await settle(); };

test('it warns two minutes before the end, and then the server says that it is over', async (t) => {
  const { phase } = tab();
  await settle();
  assert.equal(phase(), 'on');
  await pass(t, 30 * MINUTE - WARNED - SECOND);
  assert.equal(phase(), 'on');
  await pass(t, SECOND);
  assert.equal(phase(), 'warning');
  assert.deepEqual(asked, ['GET /api/auth/in-use'], 'nothing was asked in between');
  await pass(t, WARNED);
  assert.equal(phase(), 'over');
});

test('"Stay signed in" goes on for the whole time again, in every tab', async (t) => {
  const [first, second] = [tab(), tab()];
  await settle();
  await pass(t, 29 * MINUTE);
  assert.deepEqual([first.phase(), second.phase()], ['warning', 'warning']);
  await second.time.use();
  await settle();
  assert.deepEqual([first.phase(), second.phase()], ['on', 'on']);
  await pass(t, 27 * MINUTE);
  assert.deepEqual([first.phase(), second.phase()], ['on', 'on']);
  await pass(t, 2 * MINUTE);
  assert.deepEqual([first.phase(), second.phase()], ['warning', 'warning']);
});

test('the longest time can\'t be made longer, and the page says so', async (t) => {
  server.longestAt = Date.now() + 20 * MINUTE;
  const { time, phase } = tab();
  await settle();
  assert.equal(time.now().isLongest, true);
  await pass(t, 19 * MINUTE);
  await time.use();
  assert.deepEqual([phase(), time.now().isLongest], ['warning', true]);
  await pass(t, MINUTE);
  assert.equal(phase(), 'over');
});

test('after a night with the lid closed the server is asked first', async (t) => {
  const { phase, time } = tab();
  await settle();
  const seen = [];
  time.subscribe(() => seen.push(phase()));
  await sleep(t, 9 * 60 * MINUTE);
  assert.equal(phase(), 'over');
  assert.deepEqual([...new Set(seen)], ['asking', 'over'], 'no warning for a time that is long gone');
  assert.equal(asked.at(-1), 'GET /api/auth/in-use');
});

test('somebody else on the same account may have used it meanwhile: then it goes on', async (t) => {
  const { phase } = tab();
  await settle();
  server.usedAt = Date.now() + 40 * MINUTE;
  await sleep(t, 45 * MINUTE);
  assert.equal(phase(), 'on');
});

test('a busy server, or none, is never "over": it is asked again until it says', async (t) => {
  for (const status of [503, 500, 429, 'none']) {
    tabs = [];
    Object.assign(server, { status: null, usedAt: Date.now(), person: SAM });
    const { phase, time, loads } = tab();
    await settle();
    server.status = status;
    await sleep(t, 31 * MINUTE);
    assert.equal(phase(), 'unreachable', String(status));
    assert.equal(time.isHeld(), true);
    await pass(t, 5 * ASKED_AGAIN);
    assert.equal(phase(), 'unreachable');
    server.status = null;
    await pass(t, 3 * ASKED_AGAIN);
    assert.equal(phase(), 'over', `${status}: then it says so`);
    assert.equal(loads, 0);
    time.stop();
  }
});

/** A tab whose time is over, and a server that is down since. The seconds after that at which it asked */
const withServerDown = async (t) => {
  const one = tab();
  await settle();
  server.status = 503;
  asked.length = 0;
  await sleep(t, 31 * MINUTE);
  const since = Date.now();
  const times = [];
  const wait = async (ms) => { for (let gone = 0; gone < ms; gone += SECOND) { const before = asked.length; await pass(t, SECOND); for (let n = before; n < asked.length; n += 1) times.push((Date.now() - since) / SECOND); } };
  assert.equal(asked.length, 1);
  return { one, times, wait };
};

test('a server that stays down for 8 hours: a forgotten tab asks ever more seldom, and is told within five minutes', async (t) => {
  const { one, times, wait } = await withServerDown(t);
  await wait(8 * 60 * MINUTE);
  assert.deepEqual(times.slice(0, 7), [10, 30, 70, 150, 310, 610, 910]);
  assert.ok(times.length <= 100, `${times.length} questions, and not one every ten seconds`);
  assert.deepEqual([one.phase(), one.time.isHeld(), one.loads], ['unreachable', true, 0], 'covered all the time');
  server.status = null;
  await wait(ASKED_AT_LEAST);
  assert.equal(one.phase(), 'over');
  const answered = asked.length;
  await wait(60 * MINUTE);
  assert.equal(asked.length, answered, 'and then it asks no more');
});

test('somebody at the page while the server is down: asked at once, and soon again. Not more often than before, whatever they do', async (t) => {
  for (const sign of ['pointermove', 'keydown', 'focus', 'visibilitychange']) {
    tabs = [];
    Object.assign(server, { status: null, usedAt: Date.now(), person: SAM });
    const { one, times, wait } = await withServerDown(t);
    await wait(2 * 60 * MINUTE);
    const before = asked.length;
    one.fire(sign);
    await settle();
    assert.equal(asked.length, before + 1, `${sign}: at once`);
    times.length = 0;
    const since = Date.now();
    await wait(30 * SECOND);
    assert.equal(times.length, 2, `${sign}: after 10 and 20 seconds again`);
    assert.ok(Date.now() - since <= 30 * SECOND);
    one.time.stop();
  }
  tabs = [];
  Object.assign(server, { status: null, usedAt: Date.now(), person: SAM });
  const { one, wait } = await withServerDown(t);
  for (let second = 0; second < 300; second += 1) { one.fire('pointermove'); one.fire('keydown'); await wait(SECOND); }
  assert.ok(asked.length <= 31, `${asked.length} in five minutes of moving the mouse`);
  Object.assign(server, { status: null, usedAt: Date.now(), person: SAM });
  await wait(ASKED_AGAIN);
  one.fire('pointermove');
  await settle();
  assert.equal(one.phase(), 'on', 'back as soon as the server is');
  const answered = asked.length;
  for (let second = 0; second < 60; second += 1) { one.fire('pointermove'); await wait(SECOND); }
  assert.equal(asked.length, answered, 'using a page that isn\'t covered asks nothing here');
});

test('in the warning a busy server doesn\'t end it either, and "Stay signed in" says that it failed', async (t) => {
  const { phase, time } = tab();
  await settle();
  await pass(t, 29 * MINUTE);
  server.status = 503;
  await assert.rejects(time.use());
  assert.equal(phase(), 'warning');
  server.status = null;
  await time.use();
  assert.equal(phase(), 'on');
});

test('signed in again in another window: the page goes on, for the same person in the same place only', async (t) => {
  const others = { 'the same': [SAM, 'on', 0], 'another person': [{ ...SAM, id: 'eve' }, 'over', 1], 'another organization': [{ ...SAM, organizationId: 'two' }, 'over', 1], 'only half an answer': [{ ...SAM, dbUnavailable: true }, 'over', 0] };
  for (const [name, [person, phase, loads]] of Object.entries(others)) {
    for (const way of ['storage', 'focus', 'visibilitychange']) {
      tabs = [];
      Object.assign(server, { usedAt: Date.now(), person: SAM });
      const one = tab();
      await settle();
      await sleep(t, 31 * MINUTE);
      assert.equal(one.phase(), 'over');
      one.fire('focus');
      await settle();
      assert.deepEqual([one.phase(), one.loads], ['over', 0], 'not signed in yet');
      Object.assign(server, { usedAt: Date.now(), person });
      one.fire(way, { key: ENDS_KEY, newValue: JSON.stringify({ endsAt: Date.now() + 30 * MINUTE, isLongest: false }) });
      await settle();
      assert.deepEqual([one.phase(), one.loads], [phase, loads], `${name}, by ${way}`);
      one.time.stop();
    }
  }
});

test('a sign-in that ended earlier than it was said is found at the next use, and covered', async () => {
  const { time, phase } = tab();
  await settle();
  server.person = null;
  await assert.rejects(time.use());
  assert.deepEqual([phase(), time.isHeld()], ['over', true]);
});

test('somebody who was switched off gets what they get everywhere: the page loads again', async (t) => {
  const one = tab();
  await settle();
  server.status = 403;
  await sleep(t, 31 * MINUTE);
  assert.equal(one.loads, 1);
});

// ---- Somebody else signs in, in another tab ----

const ALEX = { id: 'alex', organizationId: 'two', sub_organizationId: 9 };
/** Sam's tab in each phase, with the clock at that moment */
const PHASES = {
  on: async () => {},
  warning: async (t) => { await pass(t, 29 * MINUTE); },
  asking: async (t) => { server.slow = new Promise((done) => { server.go = done; }); await sleep(t, 31 * MINUTE); },
  unreachable: async (t) => { server.status = 503; await sleep(t, 31 * MINUTE); server.status = null; },
  over: async (t) => { await sleep(t, 31 * MINUTE); }
};
const WAYS = {
  'their tab opens': async () => { tab(ALEX); },
  'their tab is used': async (t, one) => { one.fire('storage', { key: ENDS_KEY, newValue: JSON.stringify({ endsAt: Date.now() + 30 * MINUTE, isLongest: false, signIn: 'of alex' }) }); },
  'an old word about Sam comes late': async (t, one) => { one.fire('storage', { key: ENDS_KEY, newValue: JSON.stringify({ endsAt: Date.now() + 30 * MINUTE, isLongest: false, signIn: 'of sam' }) }); },
  'this tab is used': async (t, one) => { one.time.use().catch(() => {}); },
  'this tab is looked at': async (t, one) => { one.fire('focus'); },
  'nothing more, it asks by itself': async (t) => { await pass(t, 31 * MINUTE); }
};

test('a page never goes on for somebody else, whatever it was showing and however it hears of them', async (t) => {
  for (const [phase, goThere] of Object.entries(PHASES)) {
    for (const [way, hears] of Object.entries(WAYS)) {
      // Looking at an open page asks nothing here (the tab watch does), and a page that is over waits for a sign
      if ((/looked|old word/.test(way) && ['on', 'warning'].includes(phase)) || (way.includes('by itself') && phase === 'over')) continue;
      tabs = [];
      Object.assign(server, { status: null, slow: null, usedAt: Date.now(), person: SAM });
      const one = tab();
      await settle();
      await goThere(t);
      assert.equal(one.phase(), phase);
      const seen = [];
      one.time.subscribe(() => seen.push(one.phase()));
      Object.assign(server, { usedAt: Date.now(), unused: 60 * MINUTE, person: ALEX });
      await hears(t, one);
      server.go?.();
      server.slow = null;
      await settle();
      server.unused = 30 * MINUTE;
      const where = `${phase}: ${way}`;
      assert.ok(one.loads > 0, `${where}: it loads again`);
      assert.ok(one.time.isHeld(), `${where}: covered until then`);
      if (!['on', 'warning'].includes(phase)) assert.ok(!seen.includes('on'), `${where}: not for a moment`);
      for (const each of tabs) each.time.stop();
    }
  }
});

test('while nobody can say who is signed in, the page stays covered, and covered tabs don\'t wake each other', async (t) => {
  for (const unsaid of ['busy', 'half an answer']) {
    tabs = [];
    Object.assign(server, { status: null, busy: null, usedAt: Date.now(), person: SAM });
    const [two, one] = [tab(), tab()];
    await settle();
    await sleep(t, 31 * MINUTE);
    Object.assign(server, { usedAt: Date.now(), person: unsaid === 'busy' ? SAM : { ...SAM, dbUnavailable: true }, busy: unsaid === 'busy' ? '/api/user' : null });
    one.fire('focus');
    await settle();
    asked.length = 0;
    await pass(t, 6 * ASKED_AGAIN);
    assert.deepEqual([one.phase(), two.phase(), one.loads], ['over', 'over', 0], unsaid);
    assert.ok(asked.length <= 2 * 2 * 7, `${unsaid}: ${asked.length} questions in a minute, from both`);
    Object.assign(server, { busy: null, person: SAM });
    await pass(t, ASKED_AGAIN);
    assert.deepEqual([one.phase(), two.phase()], ['on', 'on'], `${unsaid}: one is back, and the other hears of it`);
    for (const each of tabs) each.time.stop();
  }
});

test('they sign in again while an older "over" is still on its way: the page goes on', async (t) => {
  const one = tab();
  await settle();
  let go;
  ended();
  server.late = new Promise((done) => { go = done; });
  await sleep(t, 31 * MINUTE);
  Object.assign(server, { usedAt: Date.now(), person: SAM });
  one.fire('storage', { key: ENDS_KEY, newValue: JSON.stringify({ endsAt: Date.now() + 30 * MINUTE, isLongest: false, signIn: 'of sam' }) });
  server.late = null;
  go();
  await settle();
  await settle();
  assert.equal(one.phase(), 'on');
});

test('back with only seconds left, which pass while it asks: the server is asked again', async (t) => {
  const one = tab();
  await settle();
  await sleep(t, 31 * MINUTE);
  let go;
  Object.assign(server, { usedAt: Date.now() - 30 * MINUTE + 2 * SECOND, person: SAM, late: { '/api/user': new Promise((done) => { go = done; }) } });
  one.fire('focus');
  await settle();
  await sleep(t, 5 * SECOND);
  go();
  await settle();
  assert.equal(one.phase(), 'over');
});

test('the other tabs hear times only from a page whose person is confirmed', async (t) => {
  // An open page, answered about somebody else; and covered ones, while nobody can say who it is
  for (const [phase, unsaid] of [['on', 'somebody else'], ['over', 'busy'], ['unreachable', 'busy'], ['over', 'somebody else']]) {
    const where = `${phase}: ${unsaid}`;
    tabs = [];
    Object.assign(server, { status: null, busy: null, usedAt: Date.now(), person: SAM });
    const one = tab();
    await settle();
    await PHASES[phase](t);
    assert.equal(one.phase(), phase);
    delete storage[ENDS_KEY];
    Object.assign(server, { usedAt: Date.now(), person: unsaid === 'busy' ? SAM : ALEX, busy: unsaid === 'busy' ? '/api/user' : null });
    await one.time.use();
    one.fire('focus');
    await settle();
    assert.equal(storage[ENDS_KEY], undefined, where);
    if (unsaid === 'busy') {
      server.busy = null;
      await pass(t, ASKED_AGAIN);
      assert.equal(JSON.parse(storage[ENDS_KEY]).signIn, 'of sam', `${where}: confirmed since`);
    }
    one.time.stop();
  }
});

test('the tabs of one sign-in take each other\'s times without asking', async () => {
  const [one, two] = [tab(), tab()];
  await settle();
  asked.length = 0;
  await two.time.use();
  await settle();
  assert.deepEqual([one.phase(), two.phase(), asked], ['on', 'on', ['POST /api/auth/in-use']]);
});

// ---- What the page itself was asking when it was over ----

const save = async (url = '/api/user/profile', init = { method: 'PUT' }) => { const sent = await window.fetch(url, init).catch((error) => error); await settle(); return sent; };
const backAgain = async (one) => { Object.assign(server, { usedAt: Date.now(), person: SAM }); one.fire('focus'); await settle(); };
const ended = () => { server.person = null; };

test('a refused save or list covers the page at once, and what it asks goes on unchanged', async () => {
  for (const method of ['PUT', 'GET']) {
    tabs = [];
    Object.assign(server, { usedAt: Date.now(), person: SAM });
    const one = tab();
    await settle();
    ended();
    const refusal = { status: 401, ok: false };
    one.answers = async () => refusal;
    assert.equal(await save('/api/x', { method }), refusal);
    assert.deepEqual([one.phase(), one.loads], ['over', 0], method);
    assert.equal(one.time.now().lost, null, 'not under the cover');
    await backAgain(one);
    assert.deepEqual([one.phase(), one.time.now().lost], ['on', method === 'PUT' ? 'refused' : null], method);
    one.time.read();
    assert.equal(one.time.now().lost, null);
    one.time.stop();
  }
});

test('a save that fails under the cover is told afterwards, also when nobody knows whether it was saved', async (t) => {
  const gone = async () => { throw new TypeError('no network'); };
  const says = (status) => async () => ({ status, ok: status < 400 });
  for (const [answers, lost] of [[says(401), 'refused'], [says(403), 'refused'], [says(503), 'unknown'], [gone, 'unknown'], [says(200), null], [async () => { throw new DOMException('', 'AbortError'); }, null]]) {
    tabs = [];
    Object.assign(server, { usedAt: Date.now(), person: SAM });
    const one = tab();
    await settle();
    await sleep(t, 31 * MINUTE);
    one.answers = answers;
    const sent = await save();
    if (answers === gone) assert.ok(sent instanceof TypeError, 'whoever asked gets the error as it was');
    await backAgain(one);
    assert.deepEqual([one.phase(), one.time.now().lost], ['on', lost], String(answers));
    one.time.stop();
  }
});

test('only our own server saying that the sign-in is over covers the page: a refusal for another reason doesn\'t, and the page says it itself', async (t) => {
  const one = tab();
  await settle();
  one.answers = async () => ({ status: 401, ok: false });
  await save();
  assert.equal(one.phase(), 'on');
  const before = asked.length;
  one.answers = async () => ({ status: 403, ok: false });
  await save();
  one.answers = async () => ({ status: 503, ok: false });
  await save();
  await save('/_next/data/x.json');
  await save('/api/user', {});
  one.answers = async () => ({ status: 401, ok: false });
  await save('https://elsewhere.test/api/x');
  await save('https://elsewhere.test/api/x', { method: 'GET' });
  assert.equal(asked.length, before, 'only a refusal of the app asks');
  await sleep(t, 31 * MINUTE);
  await backAgain(one);
  assert.equal(one.time.now().lost, null);
});

test('with nobody signed in, or on the server, a failed request is nothing', async () => {
  const one = tab();
  one.time.stop();
  await settle();
  const before = asked.length;
  one.answers = async () => ({ status: 401, ok: false });
  await save();
  assert.deepEqual([one.phase(), asked.length], ['none', before]);
  delete globalThis.window;
  noteFailure('/api/x', 'PUT', 401);
});

test('the page is held only once the time is over', async (t) => {
  const { time } = tab();
  await settle();
  assert.equal(time.isHeld(), false);
  await pass(t, 29 * MINUTE);
  assert.equal(time.isHeld(), false, 'in the warning a sign-out elsewhere still loads the page again');
  time.stop();
  assert.equal(time.isHeld(), false);
});

test('without a storage, and with a first answer that failed, it still works', async (t) => {
  server.status = 'none';
  const one = tab();
  window.localStorage.setItem = () => { throw new Error('refused'); };
  await settle();
  assert.equal(one.phase(), 'on');
  server.status = null;
  await one.time.use();
  await settle();
  await pass(t, 28 * MINUTE);
  assert.equal(one.phase(), 'warning');
});

test('back, but the server is busy just then: asked again, and the page goes on by itself', async (t) => {
  for (const busy of ['/api/user', '/api/auth/in-use']) {
    tabs = [];
    Object.assign(server, { status: null, usedAt: Date.now(), person: SAM });
    const one = tab();
    await settle();
    await sleep(t, 31 * MINUTE);
    Object.assign(server, { usedAt: Date.now(), person: SAM, busy });
    one.fire('focus');
    await settle();
    assert.equal(one.phase(), 'over', busy);
    server.busy = null;
    await pass(t, ASKED_AGAIN);
    assert.deepEqual([one.phase(), one.loads], ['on', 0], busy);
    one.time.stop();
  }
});

test('switched off while the page waited: it loads again instead of asking for ever', async (t) => {
  const one = tab();
  await settle();
  await sleep(t, 31 * MINUTE);
  server.status = 403;
  one.fire('focus');
  await settle();
  assert.equal(one.loads, 1);
});

test('with nobody shown it tells the other tabs, and shows nothing itself', async (t) => {
  const [waiting, window2] = [tab(), tab()];
  window2.time.stop();
  await settle();
  await sleep(t, 31 * MINUTE);
  Object.assign(server, { usedAt: Date.now(), person: SAM });
  await window2.time.refresh();
  await settle();
  assert.deepEqual([waiting.phase(), window2.phase()], ['on', 'none']);
});

test('an answer that comes after the sign-out covers nothing', async (t) => {
  const one = tab();
  await settle();
  server.person = null;
  t.mock.timers.setTime(Date.now() + 31 * MINUTE);
  t.mock.timers.tick(1);
  one.time.stop();
  await settle();
  assert.equal(one.phase(), 'none');
});
