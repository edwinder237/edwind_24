// Run with: node --test tests/unit/failedAnswerNotSignOut.test.mjs
// A failed answer is not a sign-out. Only a 401 or a 403 about the signed-in person means that nobody is signed
// in (store/reducers/user.js). A server error, an answer without its database, or no connection at all is "no
// answer": a person already in the app keeps the page; a first page load with nobody yet shows "try again"
// (components/AuthGuard.js), neither a blank page nor the way to the sign-in. The app's axios asks a failed read
// twice more (after 2 and 4 seconds), as before; after that nothing asks again by itself.
// The real store runs here; only the network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const person = { id: 'person-1', organizationId: 'org-1', sub_organizationId: 11, name: 'Made-up Person' };
let answers = [];
let asked = 0;
const adapter = async (config) => {
  asked += 1;
  const next = answers.shift() ?? { status: 200, data: person };
  if (next === 'no connection') throw Object.assign(new Error('Network Error'), { config, code: 'ERR_NETWORK' });
  const response = { ...next, statusText: '', headers: {}, config, request: {} };
  // As axios's own adapters do: an answer its validateStatus refuses is thrown
  if (config.validateStatus && !config.validateStatus(response.status)) {
    throw Object.assign(new Error(`Request failed with status code ${response.status}`), { config, response, code: 'ERR_BAD_RESPONSE' });
  }
  return response;
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('a failed answer is not a sign-out', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { default: axios } = await load('utils/axios.js');
  axios.defaults.adapter = adapter;
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  await load('store/api/courseApi.js');
  const { fetchUser, clearUser } = await load('store/reducers/user.js');
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const state = () => store.getState().user;
  const ask = async (...next) => { answers = next; asked = 0; await store.dispatch(fetchUser()); await rest(); };

  await t.test('a person already in the app keeps the page: who they are, and what the screens hold', async () => {
    await ask({ status: 200, data: person });
    globalThis.fetch = async () => Response.json([{ id: 1 }]);
    globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
    const held = store.dispatch(projectApi.endpoints.getCourses.initiate());
    await rest();
    // A server error or no connection is tried twice more by the app's axios, after 2 and 4 seconds, as before
    for (const failure of [{ status: 500, data: { error: 'Internal server error', code: 'INTERNAL_ERROR' } }, { status: 502, data: '<html>' }, 'no connection']) {
      await ask(failure, failure, failure);
      assert.equal(asked, 3, `${failure.status ?? failure}: asked three times, then no more`);
      assert.equal(state().isAuthenticated, true, `${failure.status ?? failure}: still signed in`);
      assert.equal(state().user.id, 'person-1');
      assert.equal(state().unanswered, true, 'no answer');
      assert.equal(state().isLoading, false);
      assert.equal(Object.keys(store.getState().projectApi.queries).length, 1, `${failure.status ?? failure}: nothing emptied`);
    }
    await ask({ status: 200, data: person });
    assert.equal(state().unanswered, false, 'an answer ends it');

    // A hiccup that heals itself: one 500, then a good answer on the next try. Never "no answer"
    const seen = [];
    const stop = store.subscribe(() => { seen.push(state().unanswered); });
    await ask({ status: 500, data: { error: 'Internal server error' } }, { status: 200, data: person });
    stop();
    assert.equal(asked, 2);
    assert.ok(!seen.includes(true), 'no "try again" at any moment');

    // Unanswered, the page stays; the next real 401 still brings the sign-in
    await ask({ status: 503, data: {} }, { status: 503, data: {} }, { status: 503, data: {} });
    assert.equal(state().unanswered, true);
    await ask({ status: 401, data: { error: 'Made-up: not signed in' } });
    assert.equal(state().isAuthenticated, false, 'a real 401 afterwards signs out');
    assert.equal(state().unanswered, false, 'and it is no longer "no answer"');
    held.unsubscribe();
  });

  await t.test('only a 401 or a 403 signs out', async () => {
    for (const status of [401, 403]) {
      await ask({ status: 200, data: person });
      await ask({ status, data: { error: 'Made-up refusal', code: status === 401 ? 'ACCOUNT_INACTIVE' : 'FORBIDDEN' } });
      assert.equal(state().isAuthenticated, false, `${status}`);
      assert.equal(state().user, null);
      assert.equal(state().unanswered, false);
    }
    assert.equal(state().error, 'FORBIDDEN', "the refusal's code is kept, as AuthGuard reads it");
  });

  await t.test('a first page load with nobody yet: "try again", not the sign-in; nothing asks again by itself', async () => {
    store.dispatch(clearUser());
    const down = { status: 500, data: { error: 'Internal server error' } };
    await ask(down, down, down);
    assert.equal(state().isAuthenticated, false);
    assert.equal(state().unanswered, true);
    assert.equal(state().initialized, true, 'not a blank page waiting for ever');
    assert.equal(asked, 3, 'asked three times');
    await new Promise((done) => { setTimeout(done, 300); });
    assert.equal(asked, 3, 'and not again by itself');

    // What AuthGuard draws from that: the "try again" screen, and no way to the sign-in while there is no answer
    const guard = readFileSync(new URL('../../src/components/AuthGuard.js', import.meta.url), 'utf8');
    assert.match(guard, /if \(!isLoading && !isAuthenticated && !unanswered && !redirecting\)/, 'the sign-in only when somebody said nobody');
    assert.match(guard, /if \(\(dbUnavailable && isAuthenticated\) \|\| \(unanswered && !isAuthenticated\)\) \{\s+return <TryAgainScreen \/>;/, 'the try-again screen');
    const screen = readFileSync(new URL('../../src/components/TryAgainScreen.js', import.meta.url), 'utf8');
    assert.match(screen, /const handleRetry = async \(\) => \{\s+setRetrying\(true\);\s+await refetchUser\(\);/, 'asked again only from its button');
    assert.equal((screen.match(/refetchUser\(\)/g) || []).length, 1, 'and from nowhere else');
    // The pages outside the guard show the same screen, neither turning for ever nor sending to the front page
    for (const page of ['pages/subscription-inactive.js', 'pages/onboarding.js']) {
      assert.match(readFileSync(new URL(`../../src/${page}`, import.meta.url), 'utf8'), /unanswered\) return <TryAgainScreen \/>;/, page);
    }
    assert.match(readFileSync(new URL('../../src/pages/onboarding.js', import.meta.url), 'utf8'), /if \(!userLoading && !isAuthenticated && !unanswered\) \{\s+router\.push\('\/'\);/);
    // The inactive page: somebody said nobody is signed in (401, 403) → on to the sign-in, not turning for ever
    const inactive = readFileSync(new URL('../../src/pages/subscription-inactive.js', import.meta.url), 'utf8');
    assert.match(inactive, /const signedOut = !user && !unanswered && !isLoading && !isAuthenticated;\s+useEffect\(\(\) => \{\s+if \(signedOut\) router\.replace\('\/projects'\);/);

    await ask({ status: 200, data: person });
    assert.equal(state().isAuthenticated, true, 'its button asks again, and an answer signs in');
  });

  await t.test('signing out after an unanswered question goes to the sign-in, not "try again"', async () => {
    const { logoutUser, setUser } = await load('store/reducers/user.js');
    // Unanswered as the thunk leaves it after its tries (asked for real in the tests above)
    const unanswered = async () => {
      await ask({ status: 200, data: person });
      store.dispatch(fetchUser.rejected(null, 'no answer', undefined, { error: 'Failed to fetch user', unanswered: true }));
      assert.equal(state().unanswered, true);
      assert.equal(state().isAuthenticated, true);
    };
    for (const [how, signOut] of [
      ['clearUser', () => store.dispatch(clearUser())],
      ['logout', () => store.dispatch(logoutUser.fulfilled(null, 'signed out'))],
      ['logout that failed', () => store.dispatch(logoutUser.rejected(null, 'signed out', undefined, { error: 'Made-up' }))]
    ]) {
      await unanswered();
      signOut();
      assert.equal(state().isAuthenticated, false, how);
      assert.equal(state().unanswered, false, `${how}: nobody, not "no answer"`);
    }
    await unanswered();
    store.dispatch(setUser(person));
    assert.equal(state().unanswered, false, 'a person set is an answer');
  });

  await t.test('an answer that is not a person (a page of the host, no id) is no answer, not a person', async () => {
    await ask({ status: 200, data: person });
    for (const page of ['<html>Made-up sign-in page</html>', { name: 'No id' }, null]) {
      await ask({ status: 200, data: page });
      assert.equal(state().user.id, 'person-1', `${JSON.stringify(page)}: the person stays`);
      assert.equal(state().unanswered, true);
    }
    store.dispatch(clearUser());
    await ask({ status: 200, data: '<html>Made-up sign-in page</html>' });
    assert.equal(state().isAuthenticated, false, 'nobody yet: not signed in by a page');
    assert.equal(state().user, null);
    assert.equal(state().unanswered, true, 'but "try again"');
  });

  await t.test('an own profile that was not saved: the page gets the words of the answer, and words of its own without one', async () => {
    const { updateUserProfile } = await load('store/reducers/user.js');
    for (const [answer, says] of [[{ status: 503, data: { error: 'Made-up reason' } }, 'Made-up reason'], [{ status: 502, data: '<html>' }, 'Failed to update profile'], ['no connection', 'Failed to update profile']]) {
      answers = [answer];
      const { payload } = await store.dispatch(updateUserProfile({ firstName: 'Ann' }));
      assert.deepEqual([payload.error, state().profileError], [says, says]);
    }
  });
});
