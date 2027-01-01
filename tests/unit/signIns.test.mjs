// Run with: node --test tests/unit/signIns.test.mjs
// Which sign-in still counts, and "Sign out everywhere". The real routes and the real checks behind them; only the
// sign-in service is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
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
  if (url.endsWith('/pages/callback.js')) return { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=export async function)/, 'const CallbackPage = null;') };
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
    return listOf(store.tables.organization_memberships.filter(({ userId }) => WORKOS[userId] === searchParams.get('user_id')).map((one) => ({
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
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
const { endAllSignIns, markOf, stillCounts } = await import('../../src/lib/auth/signIns.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const { publicUserInfo } = await import('../../src/lib/onboarding/onboardingClaim.js');
const { getServerSideProps } = await import('../../src/pages/callback.js');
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
  assert.equal(stillCounts({ mark: 'made-up' }, { info: null }), false, 'a mark that the person does not have');
  for (const info of [null, undefined, {}, [], 'text', { signInMark: null }]) assert.equal(stillCounts({ mark: null }, { info }), true);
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
async function signIn() {
  const state = createSignInState();
  let cookies = [];
  await getServerSideProps({ query: { code: 'c', state }, req: { headers: { cookie: `${stateCookieName()}=${state}` } }, res: { setHeader: (_, value) => { cookies = [value].flat(); } } });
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
  'src/pages/api/organization/switch-organization.js': 'does not write the info',
  'src/pages/api/organization/switch-parent-organization.js': 'does not write the info',
  'src/pages/api/user/profile.js': 'holds the person',
  'src/pages/callback.js': 'only if nothing changed since it read: the first sign-in'
};

test('every place that changes a person is known, and none brings back a mark that was ended', () => {
  const root = new URL('../../', import.meta.url);
  const found = globSync('src/**/*.js', { cwd: root }).filter((file) => /\.user\.(update|updateMany|upsert)\(/.test(readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), root), 'utf8')));
  assert.deepEqual(found.sort(), Object.keys(WRITERS).sort(), 'a new one that writes the info has to hold the person first (signIns.js), and then goes on this list');
});
