// Run with: node --test tests/unit/signIns.test.mjs
// Which sign-in still counts: automatic sign-out and "Sign out everywhere". The real routes and the real checks behind them; only the
// sign-in service is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, hkdfSync } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);
export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  // Of the sign-in callback only what runs on the server, not its screen
  if (url.endsWith('/pages/callback.js')) return { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=async function completeSignIn)/, 'const CallbackPage = null;') };
  return loaded;
};`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
process.env.PLATFORM_ADMIN_USER_IDS = 'user_BOSS00000000';
let sessions; // those at the sign-in service: { id, user, status }
let asked; // the order in which it was asked, and our own writes
let refuses; // (path) => whether it can't answer
let meanwhile; // what happens while it ends a session
const listOf = (data) => Response.json({ object: 'list', data, list_metadata: { after: null } });
globalThis.fetch = async (request, { method = 'GET', body } = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  if (refuses(pathname)) return Response.json({ message: 'somebody@two.test' }, { status: 400 });
  const [, owner] = pathname.match(/\/users\/([^/]+)\/sessions$/) ?? [];
  if (owner) { asked.push('list'); return listOf(sessions.filter(({ user }) => user === owner).map(({ id, status }) => ({ object: 'session', id, status }))); }
  if (pathname.endsWith('/sessions/revoke')) {
    const one = sessions.find(({ id }) => id === JSON.parse(body).session_id);
    asked.push(`revoke ${one.id}`);
    await meanwhile?.();
    one.status = 'revoked';
    return Response.json({});
  }
  if (pathname.endsWith('/authenticate')) {
    const access = `x.${Buffer.from(JSON.stringify({ sid: 'session-new', permissions: [] })).toString('base64')}.x`;
    return Response.json({ user: { object: 'user', id: WORKOS.sam, email: 'sam@two.test', first_name: 'S', last_name: 'S', email_verified: true }, authentication_method: 'GoogleOAuth', access_token: access, refresh_token: 'r' });
  }
  if (pathname.endsWith('/organization_memberships')) {
    await meanwhile?.();
    return listOf(store.tables.organization_memberships.filter(({ userId, status }) => status === 'active' && WORKOS[userId] === searchParams.get('user_id')).map((one) => ({
      object: 'organization_membership', id: one.workos_membership_id, user_id: WORKOS[one.userId], status: 'active', role: { slug: one.workos_role },
      organization_id: store.tables.organizations.find(({ id }) => id === one.organizationId).workos_org_id
    })));
  }
  if (pathname.endsWith('/invitations')) return listOf([]);
  if (/\/users\/[^/]+$/.test(pathname)) return Response.json({ object: 'user', id: pathname.split('/').at(-1), email: 'x@two.test', email_verified: true });
  throw new Error(`no test reaches the network: ${method} ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const { createHandler } = await import('../../src/lib/api/createHandler.js');
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken, verifySessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { attachVerifiedIdentity, buildSessionCookie, SESSION_COOKIE_NAME, USE_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
const { endAllSignIns, markOf, TIMES, timesOf, whyEnded } = await import('../../src/lib/auth/signIns.js');
const { decrypt, encrypt } = await import('../../src/lib/crypto/index.js');
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const { publicUserInfo } = await import('../../src/lib/onboarding/onboardingClaim.js');
const { getServerSideProps } = await import('../../src/pages/callback.js');
const { default: signInTimes } = await import('../../src/pages/api/organization/sign-in-times.js');
const { default: inUse } = await import('../../src/pages/api/auth/in-use.js');
const { default: logout } = await import('../../src/pages/api/auth/logout.js');
const { default: ownRoute } = await import('../../src/pages/api/auth/sign-out-everywhere.js');
const { default: adminRoute } = await import('../../src/pages/api/admin/users/[id]/sign-out.js');
const { default: ownerConsole } = await import('../../src/pages/api/internal/organizations/[id]/users/[userId].js');
const { default: ownProfile } = await import('../../src/pages/api/user/profile.js');

const WORKOS = { ada: 'user_ADA000000000', eve: 'user_EVE000000000', sam: 'user_SAM000000000', boss: 'user_BOSS00000000' };
const [HERE, THERE] = ['own-org', 'foreign-org'];
const row = (name) => store.tables.user.find(({ id }) => id === name);
const markNow = (name) => row(name).info?.signInMark;

/** Ada manages this organization and Eve the other one. Sam belongs to both, the platform's admin to this one */
test.beforeEach(async (t) => {
  for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {});
  const tables = twoOrganizations();
  const all = { ada: { [HERE]: 'admin' }, eve: { [THERE]: 'admin' }, sam: { [HERE]: 'member', [THERE]: 'member' }, boss: { [HERE]: 'member' } };
  tables.user = [...Object.keys(all), 'new'].map((name) => ({
    id: name, workos_user_id: WORKOS[name] ?? null, email: `${name}@two.test`, username: name, name, firstName: name, lastName: 'S', password: 'x', isActive: true, deletedAt: null,
    sub_organizationId: name === 'eve' ? 1001 + SHIFT : 1001, info: { kept: name, onboardingComplete: true }, createdAt: new Date(0), updatedAt: new Date(0)
  }));
  tables.user_role_assignments = [];
  tables.organization_memberships = Object.entries(all).flatMap(([userId, roles]) => Object.entries(roles).map(([organizationId, workos_role]) => (
    { id: `row-${userId}-${organizationId}`, userId, organizationId, workos_membership_id: `m-${userId}-${organizationId}`, workos_role, status: 'active', cached_at: new Date(0), createdAt: new Date(0), updatedAt: new Date(0) })));
  store = createSchemaDb(tables);
  sessions = [['s-1', 'sam'], ['s-2', 'sam'], ['s-3', 'ada']].map(([id, name]) => ({ id, user: WORKOS[name], status: 'active' }));
  sessions.push({ id: 's-0', user: WORKOS.sam, status: 'expired' });
  [asked, refuses, meanwhile] = [[], () => false, null];
  for (const id of [HERE, THERE]) invalidateSubscriptionCache(id);
  await Promise.all(Object.values(WORKOS).map((id) => invalidateClaimsCache(id)));
});

/** A device: the cookie of a sign-in made now */
const device = (name, mark = markNow(name)) => `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: WORKOS[name], sessionId: 'made-up', mark })}`;
async function call(handler, cookie, { method = 'GET', body = {}, query = {}, selected = HERE } = {}) {
  const res = makeRes();
  const cookies = [cookie, 'csrf-token=made-up', `edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`];
  await handler({ method, url: '/', query, body, headers: { cookie: cookies.join('; '), 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body, cleared: new RegExp(`${SESSION_COOKIE_NAME}=;`).test(String(res.headers?.['Set-Cookie'] ?? res.getHeader?.('Set-Cookie'))) };
}
const ok = (req, res) => res.status(200).json({ who: req.auth?.userId ?? null });
const routes = Object.fromEntries(['org', 'auth', 'public', 'platform'].map((scope) => [scope, createHandler({ scope, GET: ok })]));
const opens = async (cookie, scope = 'org', selected = HERE) => (await call(routes[scope], cookie, { selected })).status;
const endOwn = (cookie) => call(ownRoute, cookie, { method: 'POST' });
const end = (id, by = 'ada', selected = by === 'eve' ? THERE : HERE) => call(adminRoute, device(by), { method: 'POST', query: { id }, selected });

test('a person ends their sign-ins on every device, this one too, and signs in again', async () => {
  const [here, elsewhere, other] = [device('sam'), device('sam'), device('ada')];
  assert.deepEqual([await opens(here), await opens(elsewhere)], [200, 200], 'and their claims are kept from now on');
  assert.deepEqual(await endOwn(here), { status: 200, body: { success: true, isComplete: true, isOwn: true }, cleared: true });
  for (const cookie of [here, elsewhere]) assert.deepEqual([await opens(cookie), await opens(cookie, 'auth')], [401, 401]);
  assert.equal(await opens(elsewhere, 'org', THERE), 401, 'in every organization');
  assert.deepEqual([await opens(device('sam')), await opens(other)], [200, 200], 'a new sign-in, and somebody else');
  assert.deepEqual([row('sam').info.kept, row('ada').info.signInMark], ['sam', undefined]);
  const again = device('sam');
  await endOwn(again);
  assert.deepEqual([await opens(again), await opens(here), await opens(device('sam'))], [401, 401, 200], 'as often as they want, and never back');
});

test('an ended sign-in is refused with its cookies cleared; a public route goes on as for a visitor', async () => {
  const cookie = device('sam');
  await endOwn(cookie);
  const refused = await call(routes.org, cookie);
  assert.deepEqual([refused.status, refused.cleared, refused.body.code], [401, true, 'UNAUTHORIZED']);
  assert.deepEqual(await call(routes.public, cookie), { status: 200, body: { who: null }, cleared: true });
  assert.equal((await call(routes.public, device('sam'))).body.who, WORKOS.sam);
});

test('it counts in the owner console too', async () => {
  const cookie = device('boss');
  assert.equal(await opens(cookie, 'platform'), 200);
  await endOwn(cookie);
  assert.deepEqual([await opens(cookie, 'platform'), await opens(device('boss'), 'platform')], [401, 200]);
});

test('a sign-in from before there were marks counts until the person signs out everywhere', async () => {
  const before = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: WORKOS.sam, sessionId: 'made-up' })}`;
  assert.equal(await opens(before), 200);
  await endOwn(device('sam'));
  assert.equal(await opens(before), 401);
  const now = { issuedAt: Date.now() / 1000, lastUsedAt: null };
  assert.equal(whyEnded({ mark: 'made-up', ...now }, { info: null }), 'signedOut', 'a mark that the person does not have');
  for (const info of [null, undefined, {}, [], 'text', { signInMark: null }]) assert.equal(whyEnded({ mark: null, ...now }, { info }), null);
});

test('the sessions at the sign-in service end first, and only those that are open', async () => {
  const { $transaction } = store.db;
  store.db.$transaction = (...work) => { asked.push('our mark'); return $transaction.apply(store.db, work); };
  await endOwn(device('sam'));
  assert.equal(asked[0], 'list');
  assert.deepEqual([asked.slice(1, 3).sort(), asked.slice(3)], [['revoke s-1', 'revoke s-2'], ['our mark']]);
  assert.deepEqual(sessions.map(({ status }) => status), ['revoked', 'revoked', 'active', 'expired']);
});

test('when the service can\'t be reached, the sign-ins here end all the same, and the answer says so', async () => {
  for (const path of [/\/sessions$/, /\/revoke$/]) {
    refuses = (pathname) => path.test(pathname);
    const [cookie, admins] = [device('sam'), device('sam')];
    const { status, body } = await endOwn(cookie);
    assert.deepEqual([status, body.isComplete, await opens(admins)], [200, false, 401]);
    assert.equal((await end('sam')).body.isComplete, false);
  }
  assert.ok(console.error.mock.callCount() >= 4);
  assert.doesNotMatch(JSON.stringify(console.error.mock.calls.map((one) => one.arguments.map(String))), /two\.test/);
  refuses = () => false;
  assert.equal((await endOwn(device('sam'))).body.isComplete, true, 'done again');
});

test('an admin ends the sign-ins of somebody in their organization, for all of theirs', async () => {
  const [theirs, elsewhere] = [device('sam'), device('sam')];
  assert.deepEqual(await end('sam'), { status: 200, body: { success: true, isComplete: true, isOwn: false }, cleared: false });
  assert.deepEqual([await opens(theirs), await opens(elsewhere, 'org', THERE), await opens(device('sam'))], [401, 401, 200]);
  assert.equal(await opens(device('ada')), 200, 'the admin stays signed in');
  const own = device('ada');
  assert.deepEqual([(await end('ada')).body.isOwn, await opens(own)], [true, 401], 'on themselves');
});

test('nobody else can: not for another organization, not on the platform\'s admin, not without the role', async () => {
  const before = structuredClone(store.tables.user);
  const refused = [[() => end('eve'), 403], [() => end('ada', 'eve'), 403], [() => end('boss'), 403], [() => end('nobody'), 404], [() => end('new'), 400], [() => end('ada', 'sam'), 403], [() => end('ada', 'boss'), 403]];
  for (const [attempt, status] of refused) assert.equal((await attempt()).status, status, String(attempt));
  assert.deepEqual([store.tables.user, asked], [before, []], 'nothing was written or ended');
  assert.equal((await call(ownRoute, 'none=1', { method: 'POST' })).status, 401);
  assert.equal((await call(ownRoute, device('sam'))).status, 405, 'and not by opening an address');
});

test('nor for somebody who is off here, whose account goes on elsewhere', async () => {
  const theirs = device('sam');
  const membership = store.tables.organization_memberships.find(({ id }) => id === `row-sam-${HERE}`);
  for (const [record, change, before] of [[membership, { status: 'inactive' }, { status: 'active' }], [row('sam'), { isActive: false }, { isActive: true }]]) {
    Object.assign(record, change);
    assert.equal((await end('sam')).status, 403);
    assert.deepEqual([markNow('sam'), asked], [undefined, []]);
    Object.assign(record, before);
  }
  membership.status = 'inactive';
  assert.equal(await opens(theirs, 'org', THERE), 200, 'they go on working in the other organization');
  assert.equal((await end('sam', 'eve')).status, 200, 'whose admin can do it');
});

/** Sam comes back from the sign-in service */
async function signIn({ again = false, selected, goesTo, sets } = {}) {
  const state = createSignInState({ again });
  let cookies = [];
  const { redirect } = await getServerSideProps({ query: { code: 'c', state }, req: { headers: { cookie: `${stateCookieName()}=${state}${selected ? `; edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}` : ''}` } }, res: { setHeader: (_, value) => { cookies = [value].flat(); } } });
  if (sets) return cookies.filter((cookie) => cookie.startsWith(`${sets}=`)).map((cookie) => cookie.split(';')[0]);
  if (goesTo) return [redirect.destination, decrypt(decodeURIComponent(cookies.find((one) => one.startsWith('edwind_current_org=')).split(/[=;]/)[1])).organizationId];
  return cookies.find((cookie) => new RegExp(`^${SESSION_COOKIE_NAME}=[^;]`).test(cookie))?.split(';')[0];
}

test('a new sign-in has the mark of that moment, and one that was under way meanwhile ends too', async () => {
  assert.equal(await opens(await signIn()), 200, 'somebody who never signed out everywhere');
  await endOwn(device('sam'));
  const after = await signIn();
  assert.equal(await opens(after), 200);
  assert.equal(verifySessionToken(after.split('=')[1]).mark, markNow('sam'));
  meanwhile = async () => { meanwhile = null; await endOwn(device('sam')); };
  const underWay = await signIn();
  assert.equal(meanwhile, null, 'it happened while the person was signing in');
  assert.equal(await opens(underWay), 401);
});

test('the mark never goes to the browser, and a cookie takes nothing that is no mark', async () => {
  await endOwn(device('sam'));
  assert.deepEqual(publicUserInfo(row('sam').info), { kept: 'sam', onboardingComplete: true });
  assert.ok(!JSON.stringify((await call(ownProfile, device('sam'))).body).includes(markNow('sam')));
  assert.match(markOf(row('sam')), /^[\w-]{12}$/);
  for (const mark of ['', ' ', 'a b', 5, {}, 'x'.repeat(500)]) {
    let token = null;
    try { token = createSessionToken({ userId: WORKOS.sam, sessionId: 'made-up', mark }); } catch { /* refused there already */ }
    if (token) assert.equal(verifySessionToken(token), null, JSON.stringify(mark));
  }
});

// ---- Automatic sign-out ----

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
let signedIn = 100;
/** A browser that keeps its cookies as long as it is told to, on a clock that the test moves. Each is a new sign-in */
function browser(t, name) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 5, 9) });
  const sessionId = `s-${++signedIn}`;
  sessions.push({ id: sessionId, user: WORKOS[name], status: 'active' });
  const jar = { [SESSION_COOKIE_NAME]: createSessionToken({ userId: WORKOS[name], sessionId, mark: markNow(name) }) };
  const ask = async (handler, { method = 'GET', selected = HERE, query = {} } = {}) => {
    const res = makeRes();
    const cookie = Object.entries({ ...jar, ...(selected && { edwind_current_org: encodeURIComponent(encrypt({ organizationId: selected })) }) }).map((one) => one.join('=')).join('; ');
    res.redirect = (status, to) => { res.statusCode = status; res.body = to; };
    await handler({ method, url: '/', query, body: {}, headers: { cookie } }, res);
    for (const text of [res.headers?.['Set-Cookie'] ?? res.getHeader?.('Set-Cookie') ?? []].flat()) {
      const [, key, value] = text.match(/^([^=]+)=([^;]*)/);
      if (value) jar[key] = value; else delete jar[key];
    }
    return res;
  };
  return {
    jar,
    sessionId,
    pass: (ms) => t.mock.timers.setTime(Date.now() + ms),
    asks: async (scope = 'org', selected = HERE) => (await ask(routes[scope], { selected })).statusCode,
    uses: async (selected = HERE) => (await ask(inUse, { method: 'POST', selected })).statusCode,
    ask
  };
}
const strict = (id) => { store.tables.organizations.find((one) => one.id === id).info = { signInTimes: 'strict' }; };

test('a sign-in ends 8 hours after it was last used, and what a page asks by itself is no use', async (t) => {
  const { pass, asks, uses, jar } = browser(t, 'sam');
  for (let hours = 0; hours < 7; hours++) { pass(HOUR); assert.equal(await asks(), 200); }
  pass(HOUR - MINUTE);
  assert.equal(await uses(), 200);
  for (let hours = 0; hours < 7; hours++) { pass(HOUR); assert.equal(await asks(), 200); }
  pass(HOUR - 1000);
  assert.equal(await asks(), 200, 'one second before');
  pass(1000);
  assert.equal(await asks(), 401);
  assert.deepEqual(jar, {}, 'all its cookies are gone');
});

test('it ends 7 days after it began, however much it is used', async (t) => {
  const { pass, asks, uses } = browser(t, 'sam');
  for (let hours = 0; hours < 7 * 24 - 1; hours += 1) { pass(HOUR); assert.equal(await uses(), 200); }
  pass(HOUR - 1000);
  assert.equal(await asks(), 200);
  pass(1000);
  assert.equal(await asks(), 401);
});

test('an organization with the strict times: 30 minutes without use, 12 hours in all', async (t) => {
  strict(HERE);
  const first = browser(t, 'sam');
  first.pass(30 * MINUTE - 1000);
  assert.deepEqual([await first.asks(), await first.uses()], [200, 200]);
  first.pass(30 * MINUTE);
  assert.equal(await first.asks(), 401);
  const second = browser(t, 'sam');
  for (let minutes = 0; minutes < 12 * 60 - 20; minutes += 20) { second.pass(20 * MINUTE); assert.equal(await second.uses(), 200); }
  second.pass(20 * MINUTE);
  assert.equal(await second.asks(), 401);
});

test('the strictest organization of a person counts, wherever they work, and nobody else\'s', async (t) => {
  strict(HERE);
  const sams = browser(t, 'sam');
  sams.pass(30 * MINUTE);
  assert.deepEqual([await sams.asks('org', THERE), await sams.asks('org', HERE)], [401, 401], 'not even by switching');
  const eves = browser(t, 'eve');
  eves.pass(HOUR);
  assert.equal(await eves.asks('org', THERE), 200, 'she belongs to the other one only');
  // Not any more: they left, or it is switched off
  const membership = store.tables.organization_memberships.find((one) => one.userId === 'sam' && one.organizationId === HERE);
  const here = store.tables.organizations.find(({ id }) => id === HERE);
  for (const [row, status, before] of [[membership, 'inactive', 'active'], [here, 'inactive', here.status]]) {
    row.status = status;
    const later = browser(t, 'sam');
    later.pass(HOUR);
    assert.equal(await later.asks('org', THERE), 200);
    assert.equal(await later.uses(null), 200, 'nor while none is selected');
    row.status = before;
  }
});

test('all organizations of a person come with the one that each request reads anyway', async (t) => {
  const { asks } = browser(t, 'sam');
  await asks();
  const reads = [];
  for (const [table, calls] of Object.entries(store.db)) {
    for (const name of ['findMany', 'findUnique', 'findFirst', 'count']) {
      const real = calls?.[name];
      if (typeof real === 'function') calls[name] = (args) => { reads.push(`${table}.${name}`); return real(args); };
    }
  }
  assert.equal(await asks(), 200);
  assert.deepEqual(reads.filter((one) => one.startsWith('organizations.')), ['organizations.findMany']);
});

test('the strict times count without an organization selected too, or with one that is not theirs', async (t) => {
  strict(HERE);
  for (const selected of [null, THERE, 'unknown-org']) {
    const one = browser(t, 'ada');
    one.pass(30 * MINUTE - 1000);
    assert.equal(await one.uses(selected), 200, `${selected}: still in time`);
    one.pass(30 * MINUTE);
    assert.equal(await one.uses(selected), 401, `${selected}: nothing to bring back`);
    assert.deepEqual([one.jar, asked.at(-1)], [{}, `revoke ${one.sessionId}`]);
  }
});

test('the owner console ends a sign-in by itself: unused, over, and by the strict times', async (t) => {
  for (const [time, isStrict] of [[8 * HOUR], [7 * 24 * HOUR], [8 * 24 * HOUR], [30 * MINUTE, true]]) {
    if (isStrict) strict(HERE);
    const one = browser(t, 'boss');
    assert.equal(await one.asks('platform'), 200);
    one.pass(time);
    asked = [];
    assert.deepEqual([await one.asks('platform'), asked, one.jar], [401, [`revoke ${one.sessionId}`], {}], String(time));
  }
});

test('only the word "strict" makes the times shorter', () => {
  for (const info of [null, undefined, {}, [], 'strict', { signInTimes: 'Strict' }, { signInTimes: 5 }]) assert.equal(timesOf([{ info }]), TIMES.normal);
  assert.equal(timesOf([]), TIMES.normal);
  assert.equal(timesOf([{ info: null }, { info: { signInTimes: 'strict' } }]), TIMES.strict);
});

test('the session at the sign-in service ends too, once for all requests of a page', async (t) => {
  for (const [scope, selected, isStrict] of [['org', HERE], ['auth', HERE], ['public', HERE], ['platform', HERE], ['org', THERE, true]]) {
    if (isStrict) strict(selected);
    const one = browser(t, scope === 'platform' ? 'boss' : 'sam');
    one.pass(isStrict ? HOUR : 8 * HOUR);
    const kept = { ...one.jar };
    const secondTab = () => { Object.assign(one.jar, kept); };
    asked = [];
    // Three at once, one of them saying that the app is in use, and one that was sent then and arrives later
    const first = one.asks(scope, selected);
    secondTab();
    const use = one.uses(selected);
    secondTab();
    const answers = [await first, await use, await one.asks(scope, selected)];
    secondTab();
    one.pass(20000);
    answers.push(await one.asks(scope, selected));
    const no = scope === 'public' ? 200 : 401;
    assert.deepEqual([answers, asked], [[no, 401, no, no], [`revoke ${one.sessionId}`]], scope);
    assert.deepEqual(one.jar, {}, 'saying that it is in use brings nothing back');
  }
});

test('the end after 7 days is seen: the browser keeps the cookie longer, and the session at the service ends', async (t) => {
  for (const [scope, days] of [['org', 7], ['public', 8], ['auth', 96]]) {
    const one = browser(t, 'sam');
    const { [SESSION_COOKIE_NAME]: cookie } = one.jar;
    assert.equal(Number(buildSessionCookie({ userId: WORKOS.sam }).match(/Max-Age=(\d+)/)[1]), (7 + 90) * 24 * 3600);
    one.pass(days * 24 * HOUR);
    asked = [];
    const { statusCode, body } = await one.ask(routes[scope]);
    assert.deepEqual([statusCode, asked, one.jar], [scope === 'public' ? 200 : 401, [`revoke ${one.sessionId}`], {}], scope);
    if (scope === 'public') assert.equal(body.who, null);
    one.jar[SESSION_COOKIE_NAME] = cookie;
    assert.equal(await one.uses(), 401);
    assert.equal(one.jar[USE_COOKIE_NAME], undefined);
  }
});

test('a cookie that this app didn\'t issue ends nothing at the service', async (t) => {
  const one = browser(t, 'sam');
  const [version, payload, signature] = one.jar[SESSION_COOKIE_NAME].split('.');
  const old = { ...JSON.parse(Buffer.from(payload, 'base64url')), sid: 's-3', iat: 1, exp: 1 + 7 * 24 * 3600 };
  one.jar[SESSION_COOKIE_NAME] = [version, Buffer.from(JSON.stringify(old)).toString('base64url'), signature].join('.');
  assert.deepEqual([await one.asks(), asked], [401, []]);
});

test('when the service can\'t be reached, the sign-in ends here all the same, and the next request asks again', async (t) => {
  refuses = (pathname) => pathname.endsWith('/revoke');
  const { pass, asks, jar, sessionId } = browser(t, 'sam');
  pass(8 * HOUR);
  const kept = { ...jar };
  assert.deepEqual([await asks(), jar], [401, {}]);
  assert.equal(console.error.mock.callCount(), 1);
  assert.doesNotMatch(String(console.error.mock.calls[0].arguments), /two\.test/);
  refuses = () => false;
  Object.assign(jar, kept);
  assert.deepEqual([await asks(), asked], [401, [`revoke ${sessionId}`]]);
});

test('signing out works for a sign-in that is over too, and it ends at the service in every case', async (t) => {
  for (const [time, isReached, goesThere] of [[8 * HOUR, true, true], [8 * HOUR, false, true], [8 * 24 * HOUR, true, false], [8 * 24 * HOUR, false, true]]) {
    for (const canRead of [true, false]) {
      asked.length = 0;
      refuses = (pathname) => !isReached && pathname.endsWith('/revoke');
      const { pass, ask, jar, sessionId } = browser(t, 'sam');
      pass(time);
      const { findUnique } = store.db.user;
      if (!canRead) store.db.user.findUnique = async () => { throw new Error('no answer'); };
      const { statusCode, body } = await ask(logout);
      store.db.user.findUnique = findUnique;
      const where = `${time / HOUR} hours, reached ${isReached}, read ${canRead}`;
      assert.deepEqual([statusCode, body.includes(`session_id=${sessionId}`), jar], [302, goesThere, {}], where);
      if (!goesThere) assert.deepEqual(asked, [`revoke ${sessionId}`], where);
    }
  }
});

test('a sign-in from before there was this rule goes on, and follows it from its first use', async (t) => {
  const { pass, asks, uses, jar } = browser(t, 'sam');
  const [version, payload] = jar[SESSION_COOKIE_NAME].split('.');
  const { use, ...before } = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(use, 1);
  const key = Buffer.from(hkdfSync('sha256', process.env.WORKOS_COOKIE_PASSWORD, 'edbahn-session', 'session-token-v1', 32));
  const signed = `${version}.${Buffer.from(JSON.stringify(before)).toString('base64url')}`;
  jar[SESSION_COOKIE_NAME] = `${signed}.${createHmac('sha256', key).update(signed).digest('base64url')}`;
  pass(6 * 24 * HOUR);
  assert.deepEqual([await asks(), await uses()], [200, 200]);
  pass(8 * HOUR);
  assert.equal(await asks(), 401);
});

test('what says that a sign-in is in use counts for that sign-in only, and can\'t be made up', async (t) => {
  const mine = browser(t, 'sam');
  mine.pass(7 * HOUR);
  await mine.uses();
  const good = mine.jar[USE_COOKIE_NAME];
  const usedAt = (sessionToken, use) => attachVerifiedIdentity({ headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}; ${USE_COOKIE_NAME}=${use}` } }).lastUsedAt;
  const [own, now] = [mine.jar[SESSION_COOKIE_NAME], Math.floor(Date.now() / 1000)];
  assert.equal(usedAt(own, good), now);
  const began = verifySessionToken(own).issuedAt;
  const [u1, seconds, signature] = good.split('.');
  for (const bad of ['', 'x', `${u1}.${Number(seconds) + 60}.${signature}`, `${u1}.${seconds}.${'A'.repeat(43)}`, `v1.${seconds}.${signature}`, `${good}x`, own]) assert.equal(usedAt(own, bad), began, bad);
  mine.pass(-HOUR);
  assert.equal(usedAt(own, good), began, 'nor from later than now');
  // Other sign-ins, that began before this one was used
  const others = [{ userId: WORKOS.ada, sessionId: mine.sessionId }, { userId: WORKOS.sam, sessionId: 's-2' }, { userId: WORKOS.sam, sessionId: mine.sessionId }].map((one) => createSessionToken(one));
  mine.pass(HOUR);
  for (const other of others) assert.equal(usedAt(other, good), now - 3600, 'it was last used when it began');
});

test('the strict times count on a public route too: it sees a visitor then, and a visitor costs no question', async (t) => {
  for (const where of [HERE, THERE]) {
    strict(where);
    const { pass, ask, jar, sessionId } = browser(t, 'sam');
    pass(29 * MINUTE);
    assert.equal((await ask(routes.public)).body.who, WORKOS.sam);
    pass(MINUTE);
    asked.length = 0;
    const { statusCode, body } = await ask(routes.public);
    assert.deepEqual([statusCode, body.who, jar, asked], [200, null, {}, [`revoke ${sessionId}`]], where);
    store.tables.organizations.find(({ id }) => id === where).info = {};
  }
  const { organizations, user } = store.db;
  const unread = async () => { throw new Error('asked'); };
  Object.assign(store.db, { organizations: { ...organizations, findMany: unread }, user: { ...user, findUnique: unread } });
  const visitor = await call(routes.public, '');
  Object.assign(store.db, { organizations, user });
  assert.deepEqual([visitor.status, visitor.body], [200, { who: null }]);
});

test('a late answer, after signing out, does not bring the sign-in back', async (t) => {
  const { ask, asks, uses, jar } = browser(t, 'sam');
  await uses();
  const late = jar[USE_COOKIE_NAME];
  await ask(logout);
  jar[USE_COOKIE_NAME] = late;
  assert.equal(await asks(), 401);
});

// ---- The info of a person is written as a whole, by several places ----

test('switching somebody off or on in the owner console keeps the mark, also one made at that moment', async () => {
  const change = (isActive) => call(ownerConsole, device('boss'), { method: 'PUT', query: { id: HERE, userId: 'sam' }, body: { isActive } });
  for (const isActive of [false, true]) {
    const old = device('sam');
    const { findUnique } = store.db.user;
    let ends = 1;
    // Right after the console has read the person
    store.db.user.findUnique = async (args) => {
      const read = await findUnique(args);
      if (args.where.id === 'sam' && args.select?.sub_organization && ends--) await endAllSignIns(store.db, row('sam'), async () => true);
      return read;
    };
    assert.equal((await change(isActive)).status, 200);
    store.db.user.findUnique = findUnique;
    assert.equal(row('sam').isActive, isActive);
    assert.notEqual(await opens(old), 200);
  }
  assert.equal(await opens(device('sam')), 200);
  assert.equal(row('sam').info.kept, 'sam');
});

test('the person is held before their info is read', async () => {
  const steps = stepsOfTransactions(store.db);
  await endOwn(device('sam'));
  assert.deepEqual(steps.map((one) => one.map(([what]) => what)), [['user.updateMany', 'user.findUnique', 'user.update']]);
});

/** Every place that changes a person, and why it can't bring back a mark that was ended */
const WRITERS = {
  'src/lib/auth/signIns.js': 'holds the person',
  'src/lib/auth/claimsBuilder.js': 'holds the person',
  'src/lib/onboarding/firstTeam.js': 'only if the info is as it was read',
  'src/lib/onboarding/onboardingClaim.js': 'only if nothing changed since it read',
  'src/lib/onboarding/onboardingFlow.js': 'only if nothing changed since it read',
  'src/lib/organization/organizationPeople.js': 'holds the person',
  'src/lib/users/newUsers.js': 'only if nothing changed since it read: somebody who never signed in',
  'src/pages/api/auth/refresh-user.js': 'does not write the info',
  'src/pages/api/internal/organizations/[id]/status.js': 'does not write the info',
  'src/pages/api/internal/organizations/[id]/users/[userId].js': 'holds the person',
  'src/pages/api/user/profile.js': 'holds the person',
  'src/pages/callback.js': 'only if nothing changed since it read: the first sign-in'
};

test('every place that changes a person is known, and none brings back a mark that was ended', () => {
  const root = new URL('../../', import.meta.url);
  const found = globSync('src/**/*.js', { cwd: root }).filter((file) => /\.user\.(update|updateMany|upsert)\(/.test(readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), root), 'utf8')));
  assert.deepEqual(found.sort(), Object.keys(WRITERS).sort(), 'a new one that writes the info has to hold the person first (signIns.js), and then goes on this list');
});

test('the page hears how long the sign-in goes on, and asking is no use', async (t) => {
  const { pass, ask, sessionId } = browser(t, 'sam');
  const left = async (method) => (await ask(inUse, { method })).body;
  const { signIn: mine } = await left('GET');
  const times = (endsIn, isLongest = false) => ({ endsIn, isLongest, signIn: mine });
  pass(HOUR);
  assert.deepEqual(await left('GET'), times(7 * 3600));
  assert.deepEqual(await left('GET'), times(7 * 3600));
  assert.deepEqual(await left('POST'), times(8 * 3600));
  strict(HERE);
  assert.deepEqual(await left('GET'), times(30 * 60), 'the strict times count at once');
  for (let minutes = 0; minutes < 640; minutes += 20) { pass(20 * MINUTE); await left('POST'); }
  assert.deepEqual(await left('POST'), times(20 * 60, true), 'the longest time comes first');
  // The same for one sign-in, and never for two: not for another person, nor for the next sign-in of the same one
  assert.match(mine, /^[\w-]{16}$/);
  assert.ok(!mine.includes(sessionId));
  const others = ['sam', 'ada'].map((name) => browser(t, name));
  const marks = await Promise.all(others.map(async (one) => (await one.ask(inUse)).body.signIn));
  assert.equal(new Set([mine, ...marks]).size, 3);
});

test('an admin chooses the times for their organization; nobody else does, and the rest of its info stays', async () => {
  const here = store.tables.organizations.find(({ id }) => id === HERE);
  const there = structuredClone(store.tables.organizations.find(({ id }) => id === THERE));
  here.info = { address: 'kept' };
  const choose = async (choice, by = 'ada') => call(signInTimes, device(by), { method: 'POST', body: { choice, organizationId: THERE } });
  assert.equal((await call(signInTimes, device('ada'))).body.choice, 'normal');
  assert.deepEqual([(await choose('strict')).status, here.info], [200, { address: 'kept', signInTimes: 'strict' }]);
  const { body } = await call(signInTimes, device('ada'));
  assert.deepEqual([body.choice, body.choices], ['strict', TIMES]);
  for (const bad of ['Strict', '', null, undefined, 5, ['strict'], 'toString']) assert.equal((await choose(bad)).status, 400, String(bad));
  assert.deepEqual([(await choose('normal', 'sam')).status, (await call(signInTimes, device('sam'))).status], [403, 403]);
  assert.equal(here.info.signInTimes, 'strict');
  assert.deepEqual(store.tables.organizations.find(({ id }) => id === THERE), there, 'the other organization, also when it is named');
  assert.equal((await choose('normal')).status, 200);
  assert.deepEqual(here.info, { address: 'kept', signInTimes: 'normal' });
});

test('signing in again beside a page stays in its organization, if it is one of theirs, and comes back to its window', async () => {
  assert.deepEqual(await signIn({ goesTo: true, selected: THERE }), ['/projects', HERE], 'an ordinary sign-in goes as before');
  assert.deepEqual(await signIn({ goesTo: true, again: true, selected: THERE }), ['/auth/again?done=1', THERE]);
  assert.deepEqual(await signIn({ goesTo: true, again: true }), ['/auth/again?done=1', HERE]);
  assert.deepEqual(await signIn({ goesTo: true, again: true, selected: 'unknown-org' }), ['/auth/again?done=1', HERE]);
  const membership = store.tables.organization_memberships.find(({ id }) => id === `row-sam-${THERE}`);
  membership.status = 'inactive';
  assert.deepEqual(await signIn({ goesTo: true, again: true, selected: THERE }), ['/auth/again?done=1', HERE], 'they left it');
  store.tables.organization_memberships.splice(store.tables.organization_memberships.indexOf(membership), 1);
  assert.deepEqual(await signIn({ goesTo: true, again: true, selected: THERE }), ['/auth/again?done=1', HERE], 'it is somebody else\'s');
});

test('the info of an organization is written in one place, which holds it first, and every change keeps the rest', () => {
  const root = new URL('../../', import.meta.url);
  const sources = globSync('src/**/*.js', { cwd: root }).map((file) => [file, readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), root), 'utf8')]);
  const writes = sources.flatMap(([file, text]) => [...text.matchAll(/\borganizations\.(?:update|updateMany|upsert)\((?:[^()]|\([^()]*\))*\)/g)].map(([call]) => [file, /\binfo\b/.test(call)]));
  assert.deepEqual([...new Set(writes.filter(([, isInfo]) => isInfo).map(([file]) => file))], ['src/lib/organization/changeOrganization.js']);
  assert.ok(writes.length >= 5, 'the others are found too');
  const changes = sources.flatMap(([file, text]) => text.split(/await changeOrganization\(/).slice(1).map((rest) => [file, rest.slice(0, 700)]));
  assert.equal(changes.length, 7);
  for (const [file, change] of changes) assert.match(change, /\binfo: \{\s*\.\.\.info\b/, file);
});

test('who signs out themselves leaves no chosen organization behind; a sign-in that ends in another way does', async () => {
  const forgets = async (handler, cookie, options) => {
    const res = makeRes();
    await handler({ url: '/', query: {}, body: {}, ...options, headers: { cookie: [cookie, 'csrf-token=made-up', `edwind_current_org=${encodeURIComponent(encrypt({ organizationId: HERE }))}`].join('; '), 'x-csrf-token': 'made-up' } }, res);
    const set = [res.headers?.['Set-Cookie'] ?? res.getHeader?.('Set-Cookie') ?? []].flat();
    return [set.some((one) => one.startsWith(`${SESSION_COOKIE_NAME}=;`)), set.some((one) => /^edwind_current_org=; HttpOnly; Path=\/; Max-Age=0/.test(one))];
  };
  assert.deepEqual(await forgets(logout, device('sam'), { method: 'GET' }), [true, true]);
  assert.deepEqual(await forgets(adminRoute, device('ada'), { method: 'POST', query: { id: 'sam' } }), [false, false], 'somebody else\'s is not in this browser');
  assert.deepEqual(await forgets(routes.org, device('sam', 'another-mark'), { method: 'GET' }), [true, false], 'signing in again beside an open page goes on there');
  assert.deepEqual(await forgets(ownRoute, device('sam'), { method: 'POST' }), [true, true]);
  assert.deepEqual(await forgets(adminRoute, device('ada'), { method: 'POST', query: { id: 'ada' } }), [true, true], 'an admin their own, in the list of people');
});

test('whatever the address to sign out says, the person is signed out and lands on a page; the log names the field only', async (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  for (const [returnTo, isOdd] of [[undefined, false], ['', false], ['/?error=account_inactive', false], ['https://made-up.test', false], [['/made-up-a', '/made-up-b'], true], [{ a: 'made-up' }, true], ['made-up'.repeat(2000), true]]) {
    warned.mock.resetCalls();
    const { ask, jar } = browser(t, 'sam');
    const { statusCode, body } = await ask(logout, { query: { returnTo } });
    assert.deepEqual([statusCode, jar], [302, {}], String(returnTo).slice(0, 30));
    assert.ok(!body.includes('made-up.test'));
    const lines = warned.mock.calls.map((call) => call.arguments).filter(([line]) => line.startsWith('A request differs'));
    assert.equal(lines.length, isOdd ? 1 : 0);
    assert.ok(!JSON.stringify(lines).includes('made-up'));
  }
});

test('the address to sign in: beside an open page with again=1 only, and nothing is refused but what can\'t be read', async (t) => {
  const { default: signInUrl } = await import('../../src/pages/api/auth/signin-url.js');
  const { isSignInAgain } = await import('../../src/lib/auth/signInState.js');
  for (const [again, expected] of [[undefined, false], ['', false], ['0', false], ['true', false], ['1', true]]) {
    const { body, statusCode } = await browser(t, 'sam').ask(signInUrl, { query: { again, utm_source: 'made-up' } });
    assert.deepEqual([statusCode, isSignInAgain(new URL(body.url).searchParams.get('state'))], [200, expected], String(again));
  }
  const { statusCode, body } = await browser(t, 'sam').ask(signInUrl, { query: { again: ['1', '1'] } });
  assert.deepEqual([statusCode, body.details], [400, { fields: { again: 'Whether it is beside an open page can\'t be read' } }]);
});

test('when no organization can be looked up at a sign-in, the one of before stays beside an open page only', async () => {
  const { findMany } = store.db.organizations;
  store.db.organizations.findMany = async () => { throw new Error('no answer'); };
  const set = [await signIn({ selected: THERE, sets: 'edwind_current_org' }), await signIn({ again: true, selected: THERE, sets: 'edwind_current_org' })];
  store.db.organizations.findMany = findMany;
  assert.deepEqual(set, [['edwind_current_org='], []]);
});
