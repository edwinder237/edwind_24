// Run with: node --test tests/unit/signInServiceLimits.test.mjs
// The sign-in service doesn't answer, or takes its time for every question: each route still answers within the time
// that the host gives a request, and says something a person can act on. The clock is made up, so nothing waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);
export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  // Stripe has its own limits and tests. Here it only takes the time that it may
  if (decodeURIComponent(url).endsWith('/internal/organizations/[id]/index.js')) return { ...loaded, source: String(loaded.source).replace('organizationSyncWithin(STRIPE_BUDGET_MS)', '({ endForDeletion: () => globalThis.stripeTakes(STRIPE_BUDGET_MS) })') };
  return url.endsWith('/pages/callback.js') ? { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=async function completeSignIn)/, 'const CallbackPage = null;') } : loaded;
};`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const [ME, BOSS] = ['own-workos-user', 'user_BOSS00000000'];
process.env.PLATFORM_ADMIN_USER_IDS = BOSS;
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
const { scryptSync } = crypto;
const keys = new Map();
crypto.scryptSync = (secret, ...rest) => keys.get(secret) ?? keys.set(secret, scryptSync(secret, ...rest)).get(secret);

// The made-up clock: it goes on only when nothing else happens any more, to what comes next
let now = 0;
let coming = [];
const after = (ms, what) => { coming.push({ at: now + ms, what }); };
performance.now = () => now;
AbortSignal.timeout = (ms) => { const one = new AbortController(); after(ms, () => one.abort(new DOMException('', 'TimeoutError'))); return one.signal; };
/** @returns {Promise<{ answer: *, took: number }>} The answer, and after how many milliseconds of that clock */
async function timed(work) {
  const start = now;
  let end;
  const going = work().finally(() => { end = now; });
  going.catch(() => {});
  while (end === undefined) {
    for (let i = 0; i < 200 && end === undefined; i += 1) await new Promise(setImmediate);
    if (end !== undefined) break;
    coming = coming.sort((a, b) => a.at - b.at).filter(({ at }) => at >= now);
    const next = coming.shift();
    if (next) { now = next.at; next.what(); }
  }
  coming = [];
  return { answer: await going, took: end - start };
}

let store;
let service; // the memberships there
let pace; // how long it takes for each answer, in milliseconds
let asked;
const token = ['', Buffer.from(JSON.stringify({ sid: 's-1', permissions: [], role: 'admin', org_id: 'own-workos-org' })).toString('base64url'), ''].join('.');
const account = (id) => ({ object: 'user', id, email: 'own-user@example.test', email_verified: true, first_name: 'Own', last_name: 'user', created_at: '2020-01-01T00:00:00Z' });
globalThis.fetch = (request, { method = 'GET', signal } = {}) => {
  const { hostname, pathname, searchParams } = new URL(String(request));
  if (hostname !== 'api.workos.com') throw new Error(`no test reaches the network: ${hostname}`);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    asked.push(`${method} ${pathname}`); // as the real one: nothing is sent when the time is over already
    signal?.addEventListener('abort', () => reject(signal.reason));
    const [, list] = pathname.match(/\/(organization_memberships|sessions|auth_factors|invitations|users|organizations)$/) ?? [];
    const body = pathname.endsWith('/authenticate') ? { user: account(ME), authentication_method: 'GoogleOAuth', access_token: token, refresh_token: 'r' }
      : list && method === 'GET' ? { object: 'list', data: list === 'organization_memberships' ? service.filter(({ user_id }) => user_id === searchParams.get('user_id')) : [], list_metadata: {} } : account(pathname.split('/').at(-1));
    if (Number.isFinite(pace)) after(pace, () => resolve(Response.json(body)));
  });
};

useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { invalidateClaims } = await import('../../src/lib/auth/claimsManager.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { LIMITS, signInService, signInServiceFor } = await import('../../src/lib/auth/signInService.js');
const { withRequestMemory } = await import('../../src/lib/api/requestMemory.js');
const { getServerSideProps } = await import('../../src/pages/callback.js');

globalThis.stripeTakes = (ms) => new Promise((resolve) => { after(ms, () => resolve({})); });
async function begin() {
  const tables = twoOrganizations();
  const [mine, other] = tables.organization_memberships.filter(({ organizationId }) => organizationId === 'own-org');
  service = [[mine, ME], [other, 'own-workos-user-2']].map(([row, user_id]) => ({ object: 'organization_membership', id: row.workos_membership_id, user_id, status: 'active', role: { slug: row.workos_role }, organization_id: 'own-workos-org' }));
  tables.subscriptions = [{ id: 's-1', organizationId: 'own-org', planId: 'professional', status: 'active', stripeSubscriptionId: null, stripeCustomerId: null }];
  tables.user.push({ id: 'boss', workos_user_id: BOSS, email: 'boss@example.test', name: 'Boss', isActive: true, info: {} });
  store = createSchemaDb(tables);
  store.db.user.groupBy = async () => [];
  asked = [];
  for (const who of [ME, BOSS]) { await invalidateClaimsCache(who); await invalidateClaims(who); }
}
async function call(path, method, { who = ME, query = {}, body = {} } = {}) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = Object.assign(makeRes(), { redirect(status, to) { this.statusCode = status; this.body = { url: to }; return this; } });
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: who, sessionId: 's-1' })}; csrf-token=made-up; edwind_current_org=${encodeURIComponent(encrypt({ organizationId: 'own-org' }))}`;
  await route({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body, signsOut: [res.getHeader('Set-Cookie') ?? []].flat().some((line) => line.startsWith(`${SESSION_COOKIE_NAME}=`)) };
}
async function signIn() {
  const state = createSignInState();
  const { redirect } = await getServerSideProps({ query: { code: 'c', state }, req: { headers: { cookie: `${stateCookieName()}=${state}` } }, res: { setHeader: () => {} } });
  return redirect.destination;
}

const person = { id: 'own-org', userId: 'own-user-2' };
const ROUTES = [
  ['user', 'GET'], ['user/profile', 'GET'], ['user/profile', 'PUT', { body: { firstName: 'Ann' } }], ['auth/refresh-user', 'POST'], ['auth/password-reset', 'POST'],
  ['courses/fetchCourses', 'GET'], ['admin/users/index', 'GET'], ['admin/users/invite', 'POST', { body: { email: 'new@example.test', firstName: 'New', lastName: 'One', role: 'member', appRoleId: 1, subOrganizationId: 1001 } }],
  ['admin/users/[id]/role', 'PUT', { query: { id: 'own-user-2' }, body: { role: 'admin' } }], ['admin/users/[id]/sign-out', 'POST', { query: { id: 'own-user-2' } }],
  ['auth/sign-out-everywhere', 'POST'],
  ['organization/initialize-session', 'POST'], ['organization/list-organizations', 'GET'], ['organization/list-parent-organizations', 'GET'],
  ['organization/switch-organization', 'POST', { body: { subOrganizationId: 1002 } }], ['organization/switch-parent-organization', 'POST', { body: { organizationId: 'own-org' } }],
  ['organization/sub-organizations/create', 'POST', { body: { title: 'New' } }], ['organization/sub-organizations/[id]', 'PUT', { query: { id: '1002' }, body: { title: 'New' } }],
  ['internal/organizations', 'GET', { who: BOSS }], ['internal/organizations/[id]/index', 'GET', { who: BOSS, query: { id: 'own-org' } }],
  ['internal/organizations/[id]/index', 'DELETE', { who: BOSS, query: { id: 'own-org' }, body: { confirmTitle: 'Own organization' } }],
  ['internal/organizations/[id]/users/[userId]', 'DELETE', { who: BOSS, query: person }], ['internal/usage/workos', 'GET', { who: BOSS }]
];

for (const [path] of ROUTES) await import(`../../src/pages/api/${path}.js`);
test.before(async () => { // what loads at the first use loads now: that isn't on the made-up clock
  pace = 0;
  await begin();
  await timed(() => call('user', 'GET'));
  await begin();
  await timed(signIn);
});
const quiet = (t) => { for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, () => {}); };
const QUICK = 50;
const SILENT = Infinity;
const SLOW = LIMITS.question - 100; // each answer comes just in time, so only all of them together are too much

/** An invitation counts its own ten seconds, after what the checks asked. Everything else has the limit of the request */
const mayTake = (path) => (path === 'admin/users/invite' ? LIMITS.question + 10000 : LIMITS.request);

test('each route answers in time, also when the service doesn\'t or takes long for every question', async (t) => {
  quiet(t);
  for (const isKept of [false, true]) { // whether this server remembers what the person may do
    for (const [path, method, given] of ROUTES) {
      const at = async (speed) => {
        await begin();
        pace = QUICK;
        if (isKept) await timed(() => call('organization/list-organizations', 'GET', given));
        pace = speed;
        return timed(() => call(path, method, given));
      };
      const usual = await at(QUICK);
      assert.ok(usual.answer.status < 300, `${path}: ${JSON.stringify(usual.answer)}`);
      for (const speed of [SILENT, SLOW]) {
        const where = `${method} ${path}, ${speed === SILENT ? 'silent' : 'slow'}${isKept ? ', remembered' : ''}`;
        const { answer: { status, body, signsOut }, took } = await at(speed);
        assert.ok(took <= mayTake(path), `${where}: ${took} ms`);
        assert.equal(signsOut, path === 'auth/sign-out-everywhere' && status < 300, where);
        // It works all the same, or they read that they can try again
        if (status >= 300) assert.ok(status >= 500 && /try again/i.test(body.error), `${where}: ${status} ${body.error}`);
      }
    }
  }
});

test('a sign-in: to the usual notice when the service is silent, and through when it is slow', async (t) => {
  quiet(t);
  for (const [speed, goesTo] of [[QUICK, '/projects'], [SLOW, '/projects'], [SILENT, '/?error=authentication_failed']]) {
    await begin();
    pace = speed;
    const { answer, took } = await timed(signIn);
    assert.equal(answer, goesTo);
    assert.ok(took <= LIMITS.request, `${took} ms`);
  }
  // A first sign-in asks the most. What doesn't fit isn't waited for, and the next try goes on
  for (const speed of [LIMITS.question / 2, SLOW]) {
    await begin();
    store.tables.user.find(({ id }) => id === 'own-user').workos_user_id = null;
    pace = speed;
    const { answer, took } = await timed(signIn);
    assert.deepEqual([answer, took], ['/?error=authentication_failed', LIMITS.request], String(asked));
    assert.equal(store.tables.user.find(({ id }) => id === 'own-user').workos_user_id, null, 'not linked halfway');
  }
});

test('an organization with many people is deleted as far as the time goes, and it says so', async (t) => {
  quiet(t);
  await begin();
  for (let n = 0; n < 40; n += 1) {
    store.tables.user.push({ id: `p-${n}`, workos_user_id: `w-${n}`, email: `p-${n}@example.test`, isActive: true, info: {}, sub_organizationId: 1001 });
    store.tables.organization_memberships.push({ id: `m-${n}`, userId: `p-${n}`, organizationId: 'own-org', workos_membership_id: `s-${n}`, workos_role: 'member', status: 'active' });
  }
  pace = 200;
  const remove = () => timed(() => call('internal/organizations/[id]/index', 'DELETE', { who: BOSS, query: { id: 'own-org' }, body: { confirmTitle: 'Own organization' } }));
  const first = await remove();
  assert.deepEqual([first.answer.status, first.took], [502, LIMITS.request]);
  assert.match(first.answer.body.error, /^\d+ of 42 people could not be removed\. .* Please try again\.$/);
  const sent = asked.length;
  assert.ok(sent < 20, `${sent}: without any time left nothing is sent`);
  for (let again = 0; again < 3; again += 1) await remove();
  assert.equal(store.tables.organizations.some(({ id }) => id === 'own-org'), false, 'the next tries go on from there');
});

test('a question has its limit, all of a request have one together, and the next request starts afresh', async (t) => {
  quiet(t);
  const ask = (service = signInService()) => service.userManagement.getUser('u').then(() => 'answer', (error) => error.cause?.name);
  pace = SLOW;
  const four = withRequestMemory(async () => [await ask(), await ask(), await ask(), await ask()]);
  for (let again = 0; again < 2; again += 1) {
    asked = [];
    assert.deepEqual(await timed(four), { answer: ['answer', 'answer', 'TimeoutError', 'TimeoutError'], took: LIMITS.request });
    assert.equal(asked.length, 3, 'the last one isn\'t sent');
  }
  pace = SILENT;
  assert.deepEqual(await timed(ask), { answer: 'TimeoutError', took: LIMITS.question }, 'outside a request');
  const together = signInServiceFor(5000);
  assert.deepEqual(await timed(async () => [await ask(together), await ask(together)]), { answer: ['TimeoutError', 'TimeoutError'], took: 5000 });
  assert.ok(LIMITS.request <= 12000, 'the host gives a request 15 seconds, and it still has to answer');
});
