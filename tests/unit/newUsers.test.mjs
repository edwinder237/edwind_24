// Run with: node --test tests/unit/newUsers.test.mjs
// New people: everybody gets a username, also when somebody has it or two arrive at the same moment,
// and a step that fails leaves nothing half-made. Every request to the outside is answered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Sign-ups are paused for now; the sign-up route is tried here as when they are open
register(`data:text/javascript,${encodeURIComponent(`export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  if (url.endsWith('/signupPause.js')) return { ...loaded, source: String(loaded.source).replace('NEW_SIGNUPS_PAUSED = true', 'NEW_SIGNUPS_PAUSED = false') };
  // Of the sign-in callback only what runs on the server, not its screen
  if (url.endsWith('/pages/callback.js')) return { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=export async function)/, 'const CallbackPage = null;') };
  return loaded;
};`)}`);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
process.env.WORKOS_COOKIE_PASSWORD = 'made-up-'.repeat(10);
// The app's caches tidy up on a timer; it must not keep this file running
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
http.request = https.request = () => { throw new Error('nothing leaves this machine'); };
syncBuiltinESMExports();

let store;
let sent; // what the sign-in service was asked: [method, path, body]
let answer; // (method, path) => what it answers, or nothing for the usual
const token = `x.${Buffer.from(JSON.stringify({ sid: 'session-1', permissions: [] })).toString('base64')}.x`;
const list = (data) => ({ object: 'list', data, list_metadata: {} });
const usual = (method, path, body) => {
  if (path === '/user_management/invitations' && method === 'POST') return { object: 'invitation', id: 'i-1', email: body.email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' };
  if (path === '/user_management/users' && method === 'POST') return { object: 'user', id: 'new-workos-user', email: body.email };
  if (path === '/user_management/authenticate') return { user: { object: 'user', id: 'new-workos-user', email: body.email }, access_token: token, refresh_token: 'r' };
  if (path === '/organizations' && method === 'POST') return { object: 'organization', id: 'new-workos-org', name: body.name, domains: [] };
  if (path === '/user_management/organization_memberships' && method === 'POST') return { object: 'organization_membership', id: 'm-9', user_id: body.user_id, organization_id: body.organization_id, status: 'active', role: { slug: 'admin' } };
  return list([]);
};
const { fetch: realFetch } = globalThis;
globalThis.fetch = async (request, options = {}) => {
  const { pathname } = new URL(String(request?.url ?? request));
  const method = options.method ?? 'GET';
  const body = options.body ? JSON.parse(options.body) : undefined;
  sent.push([method, pathname, body]);
  const { status = 200, ...given } = answer?.(method, pathname, body) ?? usual(method, pathname, body);
  return Response.json(given, { status });
};
useAsSharedClient(() => store);
const { createUser, createUserAtSignIn, invitationService, invitePerson, InvitationNotSent, isTaken, REQUEST_MS, wasDeleted } = await import('../../src/lib/users/newUsers.js');

test.beforeEach(() => { store = createSchemaDb(twoOrganizations()); store.tables.system_roles = [{ id: 1, slug: 'viewer', isActive: true }, { id: 2, slug: 'old', isActive: false }]; sent = []; answer = undefined; });
test.beforeEach((t) => { for (const name of ['log', 'error', 'warn']) t.mock.method(console, name, () => {}); });

const users = () => store.tables.user;
const named = (email) => users().find((row) => row.email === email);
const bare = (email) => ({ email, firstName: 'N', lastName: 'N', password: 'x', info: {} });
const refuseRecords = (code, target) => { store.db.user.create = async () => { throw Object.assign(new Error('refused'), { code, meta: { target } }); }; };

test('a username is the part before the "@", with a short addition when somebody has it', async () => {
  assert.equal((await createUser(store.db, bare('sam@one.test'))).username, 'sam');
  assert.match((await createUser(store.db, bare('sam@two.test'))).username, /^sam-[0-9a-f]{6}$/);
  const both = await Promise.all(['pat@one.test', 'pat@two.test', 'pat@three.test'].map((email) => createUser(store.db, bare(email))));
  assert.equal(new Set(both.map((user) => user.username)).size, 3, 'at the same moment');
});

test('any other refusal is not tried again, and neither is a name that is never free', async () => {
  await createUser(store.db, bare('sam@one.test'));
  await assert.rejects(createUser(store.db, bare('sam@one.test')), (error) => isTaken(error, 'email') && !isTaken(error, 'username'));
  let tries = 0;
  for (const [target, expected] of [[['username'], 5], ['users_username_key', 5], [['email'], 1], [undefined, 1]]) {
    tries = 0;
    const db = { user: { create: async () => { tries += 1; throw Object.assign(new Error('refused'), { code: 'P2002', meta: { target } }); } } };
    await assert.rejects(createUser(db, bare('x@one.test')), /refused/);
    assert.equal(tries, expected, String(target));
  }
});

test('a first sign-in: a record, also when the username is taken or the person arrives twice', async () => {
  await createUser(store.db, bare('sam@one.test'));
  const person = { id: 'w-1', email: 'sam@two.test', firstName: 'Sam', lastName: '' };
  assert.deepEqual(await Promise.all([createUserAtSignIn(store.db, person), createUserAtSignIn(store.db, person)]), [true, true]);
  const made = users().filter((row) => row.workos_user_id === 'w-1');
  assert.equal(made.length, 1);
  assert.deepEqual([made[0].id, made[0].name, made[0].info.onboardingComplete, made[0].isActive], ['w-1', 'Sam', false, true]);
  // Somebody else's record with this address is not this person's
  assert.equal(await createUserAtSignIn(store.db, { id: 'w-2', email: 'sam@two.test' }), false);
  refuseRecords('P1001');
  assert.equal(await createUserAtSignIn(store.db, { id: 'w-3', email: 'x@one.test' }), false);
});

test('a person whose record was deleted is known, by account or by address; nobody else is', async () => {
  await createUser(store.db, bare('gone@one.test'));
  Object.assign(named('gone@one.test'), { workos_user_id: 'w-gone', deletedAt: new Date() });
  await createUser(store.db, bare('here@one.test'));
  const asked = [{ id: 'w-gone', email: 'new@one.test' }, { id: 'w-9', email: 'gone@one.test' }, { id: 'w-9', email: 'here@one.test' }, { id: 'w-9', email: 'nobody@one.test' }];
  assert.deepEqual(await Promise.all(asked.map((user) => wasDeleted(store.db, user))), [true, true, false, false]);
});

const service = (sendInvitation) => ({ userManagement: { sendInvitation } });
const invitation = (values) => ({ db: store.db, email: 'sam@two.test', role: 'member', organizationId: 'own-org', workosOrgId: 'own-workos-org', subOrganizationId: 1001, invitedBy: 'own-user', workosUserId: 'own-workos-user', ...values });

test('an invitation: the record and the role are there before the email goes out', async () => {
  let before;
  const workos = service(async () => { before = structuredClone([named('sam@two.test'), store.tables.user_role_assignments.at(-1)]); return { id: 'i-1' }; });
  const { user } = await invitePerson(invitation({ workos, appRoleId: 1 }));
  assert.deepEqual([before[0].id, before[0].isActive, before[0].sub_organizationId], [user.id, false, 1001]);
  assert.deepEqual([before[1].userId, before[1].roleId, before[1].organizationId], [user.id, 1, 'own-org']);
  const { workos_invitation_id: number, pendingRole, invitedToOrganizationId } = named('sam@two.test').info;
  assert.deepEqual([number, pendingRole, invitedToOrganizationId], ['i-1', 'member', 'own-org']);
});

test('an invitation that is not sent leaves no record; a record that is refused sends nothing', async () => {
  const count = [users().length, store.tables.user_role_assignments.length];
  const reason = new Error('no');
  await assert.rejects(invitePerson(invitation({ workos: service(async () => { throw reason; }), appRoleId: 1 })), (error) => error instanceof InvitationNotSent && error.cause === reason);
  assert.deepEqual([users().length, store.tables.user_role_assignments.length], count);
  // The shared client keeps a deleted person, marked as deleted, and the address with it
  assert.ok(!store.writes.some(({ op }) => op.startsWith('delete')), 'nothing is kept, so there is nothing to delete');
  let mails = 0;
  refuseRecords('P1001');
  await assert.rejects(invitePerson(invitation({ workos: service(async () => { mails += 1; }) })), /refused/);
  assert.equal(mails, 0);
});

// What the sign-in service made without the app hearing of it
const INVITATIONS = '/user_management/invitations';
const open = (values) => ({ object: 'invitation', id: 'i-9', email: 'sam@two.test', state: 'pending', inviter_user_id: 'own-workos-user', created_at: new Date().toISOString(), ...values });
const revoked = () => sent.map(([, path]) => path).filter((path) => path.endsWith('/revoke'));
const failing = async (post, found, looks = []) => {
  sent = [];
  answer = (method, path) => (path !== INVITATIONS ? open() : method === 'POST' ? post : list(looks.length > 0 ? looks.shift() : found));
  await assert.rejects(invitePerson(invitation({ workos: invitationService(50), appRoleId: 1 })));
  assert.equal(named('sam@two.test'), undefined, 'no record is kept');
  return { sends: mails().length, looks: sent.filter(([method, path]) => method === 'GET' && path === INVITATIONS).length, revoked: revoked() };
};

test('a send without an answer is cut off, and the invitation it made is revoked', { timeout: 10000 }, async () => {
  // A server on this machine that takes the request and never answers, so that the abort is a real one
  let closed = 0;
  const silent = http.createServer((request) => request.socket.once('close', () => { closed += 1; }));
  await new Promise((resolve) => { silent.listen(0, '127.0.0.1', resolve); });
  const real = globalThis.fetch;
  globalThis.fetch = (request, options) => (options.method === 'POST' && String(request).endsWith(INVITATIONS)
    ? real(request, options).then(() => realFetch(`http://127.0.0.1:${silent.address().port}`, options))
    : real(request, options));
  try {
    assert.deepEqual(await failing(undefined, [open()]), { sends: 1, looks: 1, revoked: [`${INVITATIONS}/i-9/revoke`] });
    assert.deepEqual(await failing(undefined, [open()], [[]]), { sends: 1, looks: 2, revoked: [`${INVITATIONS}/i-9/revoke`] }, 'made a moment later');
    assert.equal(closed, 2, 'the requests themselves were given up');
  } finally {
    globalThis.fetch = real;
    silent.closeAllConnections();
    silent.close();
  }
  assert.ok(REQUEST_MS <= 7500, 'well inside the 15 seconds of the transaction');
});

test('a failure of the service: one send, and only the own invitation of this moment is revoked', async () => {
  const failure = { status: 502, message: 'x' };
  assert.deepEqual(await failing(failure, [open()]), { sends: 1, looks: 1, revoked: [`${INVITATIONS}/i-9/revoke`] });
  const others = [open({ inviter_user_id: 'own-workos-user-2' }), open({ created_at: new Date(Date.now() - 600000).toISOString() }), open({ state: 'accepted' })];
  assert.deepEqual(await failing(failure, others), { sends: 1, looks: 2, revoked: [] });
  assert.deepEqual(await failing({ status: 422, code: 'x', message: 'x' }, [open()]), { sends: 1, looks: 0, revoked: [] }, 'a refusal made nothing');
});

test('when the database fails after the send, the invitation is revoked', async () => {
  store.db.user.update = async () => { throw new Error('refused'); };
  assert.deepEqual(await failing(open({ id: 'i-7' }), []), { sends: 1, looks: 0, revoked: [`${INVITATIONS}/i-7/revoke`] });
});

// The routes
async function post(path, body) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  await route.POST({ method: 'POST', url: '/', query: {}, body, headers: {}, cookies: {}, orgContext: structuredClone(OWN_CONTEXT) }, res);
  return { status: res.statusCode, body: res.body };
}
const mails = () => sent.filter(([method, path]) => method === 'POST' && path === '/user_management/invitations');
const INVITE = { email: 'own-person@example.test', firstName: 'N', lastName: 'N', role: 'member', sub_organizationId: 1001 };
const NOT_POSSIBLE = 'The invitation could not be sent. Check the email address and the role.';

test('inviting a person whose username is taken works', async () => {
  users()[0].username = 'sam';
  const { status, body } = await post('admin/users/invite', { ...INVITE, email: ' sam@two.test ', appRoleId: '1' });
  assert.deepEqual([status, body.user?.email, mails().length], [200, 'sam@two.test', 1], JSON.stringify(body));
  assert.match(named('sam@two.test').username, /^sam-/);
  assert.equal(store.tables.user_role_assignments.at(-1).userId, body.user.id);
  // Invited and not joined yet: no membership, but a part of the own organization
  const again = await post('admin/users/invite', { ...INVITE, email: 'sam@two.test' });
  assert.deepEqual([again.status, again.body.error, mails().length], [400, 'A user with this email already exists', 1]);
});

test('an app role that does not exist or is not active is refused before anything is made or sent', async () => {
  const count = users().length;
  for (const appRoleId of [2, 3, 'x', { id: 1 }]) for (const email of ['new@example.test', 'foreign-user@example.test', 'own-user-2@example.test']) {
    const { status, body } = await post('admin/users/invite', { ...INVITE, email, appRoleId });
    assert.deepEqual([status, body.error, mails().length, users().length], [400, 'This role is not available. Choose another one.', 0, count], 'and the same for every address');
  }
});

test('an address of the own organization is named; one of another customer gets the same answer as any refused invitation', async () => {
  const errorFor = async (email) => { const { status, body } = await post('admin/users/invite', { ...INVITE, email }); return [status, body]; };
  assert.deepEqual(await errorFor('own-user-2@example.test'), [400, { error: 'A user with this email already exists' }]);
  assert.deepEqual(await errorFor('foreign-user@example.test'), [400, { error: NOT_POSSIBLE }]);
  // A member of this organization whose own part is with the other one
  store.tables.organization_memberships.push({ id: 'm-x', userId: named('foreign-user@example.test').id, organizationId: 'own-org' });
  assert.deepEqual(await errorFor('foreign-user@example.test'), [400, { error: 'A user with this email already exists' }]);
  assert.equal(mails().length, 0);
  for (const refusal of [{ status: 400, code: 'user_already_exists', errors: [], message: 'already exists' }, { status: 409, message: 'already invited' }, { status: 422, code: 'x', message: 'x' }]) {
    answer = (method, path) => (method === 'POST' && path === '/user_management/invitations' ? refusal : undefined);
    assert.deepEqual(await errorFor('new@example.test'), [400, { error: NOT_POSSIBLE }]);
  }
  refuseRecords('P2002', ['email']);
  assert.deepEqual(await errorFor('new@example.test'), [400, { error: NOT_POSSIBLE }], 'invited by somebody else at the same moment');
});

test('an invitation of this organization that is still open is named', async () => {
  const open = { object: 'invitation', id: 'i-0', email: 'new@example.test', state: 'pending' };
  answer = (method, path) => (path !== '/user_management/invitations' ? undefined : method === 'POST' ? { status: 400, code: 'x', errors: [], message: 'x' } : list([open]));
  const { status, body } = await post('admin/users/invite', { ...INVITE, email: 'new@example.test' });
  assert.equal(status, 400);
  assert.match(body.error, /^An invitation has already been sent to this email\./);
  open.state = 'expired';
  assert.equal((await post('admin/users/invite', { ...INVITE, email: 'new@example.test' })).body.error, NOT_POSSIBLE);
});

const SIGN_UP = { firstName: 'Sam', lastName: 'S', email: 'sam@two.test', password: 'A-made-up-1-password', organizationName: 'New', selectedPlan: 'essential', teamInvites: [{ email: 'sam@three.test', role: 'member' }, { email: 'foreign-user@example.test' }] };

test('a sign-up: a taken username, and a team invitation only for a person without an account', async () => {
  users()[0].username = 'sam';
  const { status, body } = await post('signup/complete', SIGN_UP);
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(named('sam@two.test').username, /^sam-/);
  assert.match(named('sam@three.test').username, /^sam-/);
  assert.deepEqual(mails().map(([, , { email }]) => email), ['sam@three.test']);
});

test('a sign-up whose record is refused takes the new account away again', async () => {
  refuseRecords('P1001');
  const { status } = await post('signup/complete', SIGN_UP);
  assert.equal(status, 500);
  assert.ok(sent.some(([method, path]) => method === 'DELETE' && path === '/user_management/users/new-workos-user'));
  assert.ok(!sent.some(([, path]) => path === '/organizations'));
});

// The sign-in callback, as the browser comes back from the sign-in service
const { getServerSideProps } = await import('../../src/pages/callback.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
async function signIn(user) {
  answer = (method, path) => (path === '/user_management/authenticate' ? { user: { object: 'user', first_name: 'N', last_name: 'N', ...user }, access_token: token, refresh_token: 'r' } : undefined);
  const state = createSignInState();
  let cookies = [];
  const { redirect } = await getServerSideProps({ query: { code: 'c', state }, req: { headers: { cookie: `${stateCookieName()}=${state}` } }, res: { setHeader: (_, value) => { cookies = [value].flat(); } } });
  return [redirect.destination, cookies.some((cookie) => /^(__Host-)?edbahn_session=[^;]+/.test(cookie))];
}
const FAILED = ['/?error=authentication_failed', false];
const known = { id: 'own-workos-user', email: 'own-user@example.test' };

test('signing in: a new person, a known one, an invited one, one whose record was deleted', async () => {
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), ['/onboarding', true]);
  assert.equal(named('sam@two.test').workos_user_id, 'w-1');
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, info: { onboardingComplete: true } });
  assert.deepEqual(await signIn(known), ['/projects', true]);
  await invitePerson(invitation({ email: 'pat@two.test', workos: service(async () => ({ id: 'i-1' })) }));
  assert.deepEqual(await signIn({ id: 'w-2', email: 'pat@two.test' }), ['/projects', true], 'invited');
  assert.deepEqual([named('pat@two.test').workos_user_id, named('pat@two.test').isActive], ['w-2', true]);
  named('sam@two.test').deletedAt = new Date();
  // As the shared client does: a deleted record is found only when asked for
  const { findUnique } = store.db.user;
  store.db.user.findUnique = async (args) => { const row = await findUnique(args); return row?.deletedAt ? null : row; };
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), ['/?error=account_inactive', false]);
});

test('without a record there is no session, whichever step fails; a known person still gets in', async () => {
  const failingCalls = { findUnique: 'the look-up', findFirst: 'the look-up of a deleted record', create: 'the record' };
  for (const [call, what] of Object.entries(failingCalls)) {
    store = createSchemaDb(twoOrganizations());
    store.db.user[call] = async () => { throw new Error('refused'); };
    assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), FAILED, what);
  }
  store = createSchemaDb(twoOrganizations());
  await invitePerson(invitation({ workos: service(async () => ({ id: 'i-1' })) }));
  const { update } = store.db.user;
  store.db.user.update = async (args) => { if (args.data.workos_user_id) throw new Error('refused'); return update(args); };
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), FAILED, 'an invited person who is not linked');
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, info: { onboardingComplete: true } });
  assert.deepEqual(await signIn(known), ['/projects', true], 'only the details are not updated');
});

test('people are created in one place only', () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const root = new URL('../../', import.meta.url).pathname;
  const makers = globSync('src/**/*.js', { cwd: root }).filter((path) => /\buser\.(create|createMany|upsert)\(/.test(read(path)));
  assert.deepEqual(makers, ['src/lib/users/newUsers.js']);
});
