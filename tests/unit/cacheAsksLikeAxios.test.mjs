// Run with: node --test tests/unit/cacheAsksLikeAxios.test.mjs
// The data cache sends its requests the way the app's axios does (store/api/likeTheAppsAxios.js), on the
// real store: a read without an answer is asked again, a change never; a change carries the CSRF header,
// and a change refused for the plan's limits opens the plan dialog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let replies = []; // what the server answers next, one per request: a status, 'no answer', or nothing for 200
let list = 'first';
const asked = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  asked.push({ method: request.method, name: url.pathname.split('/').pop(), csrf: request.headers?.get('x-csrf-token') ?? null });
  const reply = replies.shift();
  if (reply === 'no answer') throw new TypeError('Failed to fetch');
  if (reply === 403) return Response.json({ error: 'Resource limit exceeded', message: 'Your plan allows 2 courses' }, { status: 403 });
  if (reply) return Response.json({ error: 'Made-up failure' }, { status: reply });
  return Response.json(url.pathname.endsWith('fetchCourses') ? [{ id: 1, title: list }] : { success: true, course: { id: 1 } });
};
const rest = async () => { for (let i = 0; i < 30; i += 1) await new Promise((done) => { setTimeout(done, 2); }); };

test('the cache asks like the app\'s axios', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { courseApi, updateCourse } = await load('store/api/courseApi.js');
  const { retries } = await load('store/api/likeTheAppsAxios.js');
  const { planDialog } = await load('utils/planLimits.js');
  retries.waits = [5, 5]; // instead of 2 and 4 seconds
  const opened = [];
  t.mock.method(planDialog, 'open', async (refusal) => { opened.push(refusal.error); });
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const shown = () => courseApi.endpoints.getCourses.select()(store.getState());
  const open = async (failures) => {
    store.dispatch(projectApi.util.resetApiState());
    replies = [...failures]; asked.length = 0;
    const screen = store.dispatch(courseApi.endpoints.getCourses.initiate());
    await rest();
    return { unsubscribe: () => screen.unsubscribe() }; // not the query itself: awaiting it would wait for its answer
  };

  await t.test('a screen whose read fails once still gets its answer', async () => {
    for (const failure of [503, 500, 'no answer']) {
      const screen = await open([failure]);
      assert.equal(asked.length, 2, `${failure}: asked again once`);
      assert.deepEqual(shown().data, [{ id: 1, title: 'first' }], `${failure}: the answer is shown`);
      screen.unsubscribe();
    }
  });

  await t.test('a question sent as a POST is a read too', async () => {
    store.dispatch(projectApi.util.resetApiState());
    replies = [503]; asked.length = 0;
    const agenda = store.dispatch(projectApi.endpoints.getProjectAgenda.initiate(7));
    await rest();
    assert.deepEqual(asked.map(({ method, name }) => `${method} ${name}`), ['POST fetchProjectAgenda', 'POST fetchProjectAgenda']);
    agenda.unsubscribe();
  });

  await t.test('at most two more tries; a refusal (4xx) is not asked again', async () => {
    let screen = await open([503, 503, 503, 503]);
    assert.equal(asked.length, 3);
    assert.equal(shown().error.status, 503);
    screen.unsubscribe();
    screen = await open([404]);
    assert.equal(asked.length, 1);
    screen.unsubscribe();
  });

  await t.test('not asked again when no screen shows it any more', async () => {
    store.dispatch(projectApi.util.resetApiState());
    replies = [503]; asked.length = 0;
    const screen = store.dispatch(courseApi.endpoints.getCourses.initiate());
    await new Promise((done) => { setTimeout(done, 1); });
    screen.unsubscribe(); // the screen closed while its answer failed
    await rest();
    assert.equal(asked.length, 1);
  });

  await t.test('a change is sent once, even when it fails', async () => {
    for (const failure of [503, 'no answer']) {
      replies = [failure]; asked.length = 0;
      await store.dispatch(updateCourse({ id: 1, title: 'New' }));
      assert.deepEqual(asked.filter(({ method }) => method === 'PUT').length, 1, `${failure}`);
    }
  });

  await t.test('a read that fails while a change is saved: the answer shown is the one after the change', async () => {
    const screen = await open([]);
    replies = [503]; asked.length = 0;
    list = 'second';
    const again = store.dispatch(projectApi.util.invalidateTags([{ type: 'Course', id: 'LIST' }]));
    await new Promise((done) => { setTimeout(done, 1); }); // the list fails, and waits to ask again
    list = 'third';
    await store.dispatch(updateCourse({ id: 1, title: 'Third' })); // a change saved meanwhile
    await rest();
    assert.equal(shown().data[0].title, 'third');
    // The failed read is asked again after its wait; the change saved meanwhile has it asked once more
    assert.deepEqual(asked.map(({ method, name }) => `${method} ${name}`), ['GET fetchCourses', 'PUT updateCourse', 'GET fetchCourses', 'GET fetchCourses']);
    void again;
    list = 'first';
    screen.unsubscribe();
  });

  await t.test('a change carries the CSRF header; a read doesn\'t', async () => {
    globalThis.document = { cookie: 'other=1; __csrf=made-up-token' };
    t.after(() => { delete globalThis.document; });
    const screen = await open([]);
    replies = []; asked.length = 0;
    await store.dispatch(updateCourse({ id: 1, title: 'New' }));
    await rest();
    assert.deepEqual(asked.map(({ method, csrf }) => [method, csrf]), [['PUT', 'made-up-token'], ['GET', null]]);
    screen.unsubscribe();
  });

  await t.test('a change refused for the plan\'s limits opens the plan dialog; a read never does', async () => {
    opened.length = 0;
    replies = [403];
    await store.dispatch(updateCourse({ id: 1, title: 'New' }));
    assert.deepEqual(opened, ['Resource limit exceeded']);
    const screen = await open([403]);
    assert.deepEqual(opened, ['Resource limit exceeded']);
    screen.unsubscribe();
  });

  await t.test('two minutes before giving up, as axios', () => {
    const source = readFileSync(new URL('../../src/store/api/projectApi.js', import.meta.url), 'utf8');
    assert.match(source, /baseQuery: withFreshAnswers\(likeTheAppsAxios\(fetchBaseQuery\(\{[\s\S]*?timeout: 120000,/);
    const axios = readFileSync(new URL('../../src/utils/axios.js', import.meta.url), 'utf8');
    assert.match(axios, /timeout: 120000/);
  });
});
