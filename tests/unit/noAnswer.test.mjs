// Run with: node --test tests/unit/noAnswer.test.mjs
// A failed lookup answers "try again". Each question that a request asks the database fails once, and so does the
// sign-in service: nothing about the person changes, and nobody gets further than they would. The real routes
// behind the real checks; only the sign-in service is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

// What the app makes of the answer about the person. It loads in its own way, before the routes'
const loadScreenCode = createRequire(import.meta.url)('../helpers/appModules.cjs');
await loadScreenCode('store/index.js');
const { isHalfAnswer } = await loadScreenCode('store/sessionWatch.js');
register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const ME = 'own-workos-user';
const [OWN, FOREIGN] = ['own-org', 'foreign-org'];
let service; // the memberships at the sign-in service
let serviceAnswer; // or what it answers instead
globalThis.fetch = async (request) => {
  const { pathname } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/organization_memberships')) return serviceAnswer?.() ?? Response.json({ object: 'list', data: service, list_metadata: {} });
  if (pathname.startsWith('/user_management/users/')) return Response.json({ object: 'user', id: ME, email: 'own-user@example.test', email_verified: true, first_name: 'Own', last_name: 'user' });
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

// The key of the cookie is worked out for every request, and that is slow on purpose. Here it is always the same one
const { scryptSync } = crypto;
const keys = new Map();
crypto.scryptSync = (secret, ...rest) => keys.get(secret) ?? keys.set(secret, scryptSync(secret, ...rest)).get(secret);

let store;
useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { invalidateClaims } = await import('../../src/lib/auth/claimsManager.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME, getVerifiedUserId } = await import('../../src/lib/auth/sessionIdentity.js');
const { clearAllSubscriptionCaches } = await import('../../src/lib/features/subscriptionService.js');
const { encrypt, decrypt } = await import('../../src/lib/crypto/index.js');
const { createHandler } = await import(REAL_HANDLER);

/** The person is in one organization or in both, as an administrator or as somebody whose permissions are read */
function atTheStart({ inBoth, role = 'admin' }) {
  const tables = twoOrganizations();
  const [mine] = tables.organization_memberships.filter(({ userId }) => userId === 'own-user');
  mine.workos_role = role;
  if (inBoth) tables.organization_memberships.push({ ...mine, id: 'second', organizationId: FOREIGN, workos_membership_id: 'second-at-service' });
  tables.subscriptions = [OWN, FOREIGN].map((organizationId) => ({ id: `s-${organizationId}`, organizationId, planId: 'professional', status: 'active', stripeSubscriptionId: null, stripeCustomerId: null }));
  service = tables.organization_memberships.filter(({ userId }) => userId === 'own-user').map((row) => ({
    object: 'organization_membership', id: row.workos_membership_id, user_id: ME, status: 'active', role: { slug: role },
    organization_id: row.organizationId === OWN ? 'own-workos-org' : 'foreign-workos-org'
  }));
  serviceAnswer = null;
  store = createSchemaDb(tables);
}
const forgetClaims = async () => { await invalidateClaimsCache(ME); await invalidateClaims(ME); clearAllSubscriptionCaches(); };

const PUBLIC = createHandler({ scope: 'public', GET: async (req, res) => res.status(200).json({ who: getVerifiedUserId(req) }) });
async function call(route, method, selected, { session = createSessionToken({ userId: ME, sessionId: 'made-up' }), alsoSent = [] } = {}) {
  const handler = typeof route === 'function' ? route : (await import(`../../src/pages/api/${route}.js`)).default;
  const cookies = [...alsoSent, `${SESSION_COOKIE_NAME}=${session}`, 'csrf-token=made-up', ...(selected ? [`edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`] : [])];
  const res = Object.assign(makeRes(), { redirect(status, to) { this.statusCode = status; this.body = { url: to }; return this; } });
  await handler({ method, url: '/', query: {}, body: {}, headers: { cookie: cookies.join('; '), 'x-csrf-token': 'made-up' } }, res);
  const written = [res.getHeader('Set-Cookie') ?? []].flat().map(String);
  const choice = written.find((cookie) => cookie.startsWith('edwind_current_org='))?.split(';')[0].slice('edwind_current_org='.length);
  return { status: res.statusCode, body: res.body, choice: choice && decrypt(decodeURIComponent(choice)).organizationId, signsOut: written.some((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`)) };
}

const TRY_AGAIN = { error: 'Service temporarily unavailable, try again', code: 'SERVICE_UNAVAILABLE', statusCode: 503 };
const ROUTES = [['user', 'GET'], ['organization/initialize-session', 'POST'], ['courses/fetchCourses', 'GET'], ['admin/users/index', 'GET'], ['organization/list-organizations', 'GET'], [PUBLIC, 'GET']];

for (const [who, people, selected] of [
  ['in one organization', { inBoth: false }, OWN],
  ['in two, working in the second', { inBoth: true }, FOREIGN],
  ['in two, whose permissions are read', { inBoth: true, role: 'member' }, FOREIGN],
  ['who has selected none', { inBoth: true }, null]
]) {
  test(`somebody ${who}: whichever question fails, the answer is no "no"`, async () => {
    for (const [route, method] of ROUTES) {
      for (const isKept of [false, true]) {
        const ask = async (at) => {
          atTheStart(people);
          await forgetClaims();
          if (isKept) await call('user', 'GET', selected);
          clearAllSubscriptionCaches();
          const counted = { calls: 0 };
          const { db } = store;
          store.db = failingAt(db, at, new Error('no answer'), counted);
          const answer = await call(route, method, selected);
          store.db = db;
          return { ...answer, questions: counted.calls };
        };
        const usual = await ask(0);
        const seen = new Set();
        for (let at = 1; at <= usual.questions; at += 1) {
          const where = `${typeof route === 'function' ? 'public' : route}, question ${at} of ${usual.questions}`;
          const { status, body, choice, signsOut } = await ask(at);
          seen.add(status);
          assert.ok(status === usual.status || status >= 500, `${where}: ${status} ${JSON.stringify(body)}`);
          if (status === 503) assert.deepEqual(body, TRY_AGAIN, where);
          assert.equal(signsOut, false, where);
          assert.ok(choice === undefined || (selected === null && choice === usual.choice), `${where}: taken to ${choice}`);
          if (route !== 'user' || status !== 200) continue;
          // Either the whole answer, or one that says that it isn't
          if (!isHalfAnswer(body)) assert.deepEqual(body, usual.body, where);
          else assert.notEqual(body.subscription.status, 'incomplete', where); // that would be: pay first
        }
        if (usual.status === 200) assert.ok(seen.has(503), `${route}: the checks ask nothing`);
        // And nothing half is kept from it
        assert.equal((await call(route, method, selected)).status, usual.status);
      }
    }
  });
}

test('somebody who joined a moment ago is not told that they are in no organization', async () => {
  const ask = async (at) => {
    atTheStart({ inBoth: false });
    await forgetClaims();
    const joined = [store.tables.organization_memberships, service];
    [store.tables.organization_memberships, service] = [[], []];
    assert.equal((await call('courses/fetchCourses', 'GET', OWN)).status, 403); // and this is kept in memory
    [store.tables.organization_memberships, service] = joined;
    const counted = { calls: 0 };
    store.db = failingAt(store.db, at, new Error('no answer'), counted);
    return { ...await call('courses/fetchCourses', 'GET', OWN), questions: counted.calls };
  };
  const { status, questions } = await ask(0);
  assert.equal(status, 200);
  for (let at = 1; at <= questions; at += 1) assert.ok([200, 500, 503].includes((await ask(at)).status), `question ${at} of ${questions}`);
});

test('the sign-in service gives no answer: try again, and signing out works all the same', async () => {
  const answers = { 'a failure': () => new Response('{}', { status: 500 }), 'too many questions': () => new Response('{}', { status: 429 }), 'a key that isn\'t accepted': () => new Response('{}', { status: 401 }), 'no connection': () => { throw new TypeError('fetch failed'); } };
  for (const [what, answer] of Object.entries(answers)) {
    for (const [route, method] of ROUTES.filter(([route]) => route !== PUBLIC)) {
      atTheStart({ inBoth: true });
      await forgetClaims();
      serviceAnswer = answer;
      assert.deepEqual(await call(route, method, FOREIGN), { status: 503, body: TRY_AGAIN, choice: undefined, signsOut: false }, `${route}, ${what}`);
      // Nobody is let through by a public route either: it needs no organization, and gets none
      assert.deepEqual(await call(PUBLIC, 'GET', FOREIGN), { status: 200, body: { who: ME }, choice: undefined, signsOut: false }, what);
      serviceAnswer = null;
      assert.ok((await call(route, method, FOREIGN)).status === 200, `${route}: the next request works`);
    }
  }
});

test('signing out always works: it asks nothing, and ends the session of whoever asks, never one that a request names', async () => {
  const NAMED = ['workos_session_id', '__Secure-workos_session_id', 'workos_user_id'].map((name) => `${name}=somebody-elses`);
  const mine = createSessionToken({ userId: ME, sessionId: 'mine' });
  const [content, signature] = [mine.slice(0, mine.lastIndexOf('.')), mine.slice(mine.lastIndexOf('.'))];
  for (const state of [
    () => { serviceAnswer = () => new Response('{}', { status: 500 }); },
    () => { store.db = new Proxy({}, { get: () => { throw new Error('no answer'); } }); },
    () => { store.tables.user.find(({ id }) => id === 'own-user').isActive = false; },
    () => { store.tables.user = []; }
  ]) {
    for (const alsoSent of [[], NAMED]) {
      for (const [session, ended] of [[mine, 'mine'], ['', null], [`${content}x${signature}`, null], [`${mine}x`, null]]) {
        atTheStart({ inBoth: true });
        await forgetClaims();
        state();
        const where = `${state} ${ended} ${alsoSent.length}`;
        const signedOut = await call('auth/logout', 'GET', FOREIGN, { session, alsoSent });
        assert.deepEqual([signedOut.status, signedOut.signsOut, new URL(signedOut.body.url, 'https://app.test').searchParams.get('session_id')], [302, true, ended], where);
        // The same where only the address is asked for. That changes nothing here yet
        const address = await call('auth/signout-url', 'GET', FOREIGN, { session, alsoSent });
        assert.deepEqual([address.status, address.body.url && new URL(address.body.url).searchParams.get('session_id')], ended ? [200, ended] : [400, undefined], where);
        assert.doesNotMatch(JSON.stringify([signedOut, address]), /somebody-elses/);
      }
    }
  }
});

test('only the two routes that sign out ask nothing about the person', () => {
  const src = new URL('../../src/', import.meta.url);
  const all = readdirSync(src, { recursive: true }).filter((path) => path.endsWith('.js'));
  const which = all.filter((path) => /endsSession: true/.test(readFileSync(new URL(path, src), 'utf8').replace(/^ \*.*$/gm, '')));
  assert.deepEqual(which.sort(), ['pages/api/auth/logout.js', 'pages/api/auth/signout-url.js']);
  for (const scope of ['org', 'admin', 'auth', 'platform']) assert.throws(() => createHandler({ scope, endsSession: true, GET: () => {} }), /only with scope "public"/);
});

test('a real no stays one', async () => {
  // The account is gone at the sign-in service
  atTheStart({ inBoth: true });
  await forgetClaims();
  serviceAnswer = () => new Response('{}', { status: 404 });
  assert.equal((await call('courses/fetchCourses', 'GET', FOREIGN)).status, 401);
  assert.equal((await call(PUBLIC, 'GET', FOREIGN)).signsOut, true);

  // The selected organization is gone, switched off, or they left it: then they go on in the other one
  for (const change of [
    () => { store.tables.organizations = store.tables.organizations.filter(({ id }) => id !== FOREIGN); },
    () => { store.tables.organizations.find(({ id }) => id === FOREIGN).status = 'inactive'; },
    () => { store.tables.organization_memberships.find(({ id }) => id === 'second').status = 'inactive'; service.pop(); }
  ]) {
    atTheStart({ inBoth: true });
    await forgetClaims();
    change();
    const refused = await call('courses/fetchCourses', 'GET', FOREIGN);
    assert.ok([401, 403].includes(refused.status), String(change));
    const { status, body, choice } = await call('user', 'GET', FOREIGN);
    assert.deepEqual([status, body.organizationId, choice, isHalfAnswer(body)], [200, OWN, OWN, false], String(change));
  }
});
