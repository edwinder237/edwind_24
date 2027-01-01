// Run with: node --test tests/unit/newUsers.test.mjs
// New people: everybody gets a username, also when somebody has it or two arrive at the same moment,
// and a step that fails leaves nothing half-made. Every request to the outside is answered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { Prisma } from '@prisma/client';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
register(`data:text/javascript,${encodeURIComponent(`export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  // Of the sign-in callback only what runs on the server, not its screen
  if (url.endsWith('/pages/callback.js')) return { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=async function completeSignIn)/, 'const CallbackPage = null;') };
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
/** As our own records have them, unless a test says otherwise */
const memberships = (accountId) => {
  const person = store.tables.user.find((row) => row.workos_user_id === accountId);
  return store.tables.organization_memberships.filter((row) => row.userId === person?.id && row.status === 'active')
    .map((row) => ({ object: 'organization_membership', id: row.workos_membership_id, user_id: accountId, organization_id: store.tables.organizations.find(({ id }) => id === row.organizationId).workos_org_id, status: 'active', role: { slug: row.workos_role } }));
};
const usual = (method, path, body, search) => {
  if (path === '/user_management/invitations' && method === 'POST') return { object: 'invitation', id: 'i-1', email: body.email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' };
  if (path === '/user_management/users' && method === 'POST') return { object: 'user', id: 'new-workos-user', email: body.email };
  if (path === '/user_management/authenticate') return { user: { object: 'user', id: 'new-workos-user', email: body.email }, authentication_method: 'GoogleOAuth', access_token: token, refresh_token: 'r' };
  if (path === '/organizations' && method === 'POST') return { object: 'organization', id: 'new-workos-org', name: body.name, domains: [] };
  if (path === '/user_management/organization_memberships' && method === 'POST') return { object: 'organization_membership', id: 'm-9', user_id: body.user_id, organization_id: body.organization_id, status: 'active', role: { slug: 'admin' } };
  if (path === '/user_management/organization_memberships') return list(memberships(search.get('user_id')));
  return list([]);
};
const { fetch: realFetch } = globalThis;
globalThis.fetch = async (request, options = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  const method = options.method ?? 'GET';
  const body = options.body ? JSON.parse(options.body) : undefined;
  sent.push([method, pathname, body, searchParams]);
  const { status = 200, ...given } = await answer?.(method, pathname, body) ?? usual(method, pathname, body, searchParams);
  return Response.json(given, { status });
};
useAsSharedClient(() => store);
const { createUser, createUserAtSignIn, invitationService, invitePerson, inviteTeam, InvitationNotSent, isTaken, LIMITS, wasDeleted } = await import('../../src/lib/users/newUsers.js');
const { findByAddress, toAddress } = await import('../../src/lib/users/addresses.js');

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
  await createUser(store.db, { ...bare('\u212aim@one.test'), deletedAt: new Date() }); // only looks like a K
  await createUser(store.db, bare('here@one.test'));
  const asked = [{ id: 'w-gone', email: 'new@one.test' }, { id: 'w-9', email: 'gone@one.test' }, { id: 'w-9', email: 'Gone@One.test' }, { id: 'w-9', email: 'g_ne@one.test' }, { id: 'w-9', email: 'kim@one.test' }, { id: 'w-9', email: 'here@one.test' }, { id: 'w-9', email: 'nobody@one.test' }];
  assert.deepEqual(await Promise.all(asked.map((user) => wasDeleted(store.db, user))), [true, true, true, false, false, false, false]);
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
  // The shared client keeps a person deleted the usual way, marked as deleted, and the address with it
  assert.deepEqual(store.writes.filter(({ op }) => /delete/.test(op)).map(({ op }) => op), ['really delete']);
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
  await assert.rejects(invitePerson(invitation({ workos: invitationService({ send: 50, other: 1500 }), appRoleId: 1 })));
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
});

test('nothing is held while the service is asked, and the address stays theirs until all is looked up', async () => {
  let isOpen = false;
  const { $transaction } = store.db;
  store.db.$transaction = async (work) => { isOpen = true; try { return await $transaction(work); } finally { isOpen = false; } };
  const seen = [];
  let isSent = false;
  answer = (method, path) => {
    seen.push([isOpen, Boolean(named('sam@two.test'))]);
    if (path !== INVITATIONS) return open();
    return method === 'POST' && !isSent ? { status: 502, message: 'x' } : method === 'POST' ? open() : list([open()]);
  };
  await assert.rejects(invitePerson(invitation({ workos: invitationService() })), InvitationNotSent);
  assert.deepEqual([seen, revoked().length, named('sam@two.test')], [Array(3).fill([false, true]), 1, undefined]);
  isSent = true;
  await invitePerson(invitation({ workos: invitationService() }));
  assert.deepEqual(seen.at(-1), [false, true]);
  const { send, other, pause } = LIMITS;
  assert.ok(send + other + pause + other + other < 12000, 'the slowest one ends well before a request is cut off');
});

test('changed while the email goes out: removed or switched off, it is revoked; signed in, it counts', async () => {
  const during = (change) => { answer = (method, path) => { if (method === 'POST' && path === INVITATIONS) { change(named('sam@two.test')); return open({ id: 'i-7' }); } return open(); }; };
  const later = new Date(Date.now() + 5000);
  for (const change of [(sam) => { sam.deletedAt = sam.updatedAt = later; }, (sam) => { sam.updatedAt = later; sam.info.switchedOffAt = 'now'; }]) {
    store = createSchemaDb(twoOrganizations()); sent = [];
    during(change);
    await assert.rejects(invitePerson(invitation({ workos: invitationService() })), { code: 'P2025' });
    assert.deepEqual([revoked(), Boolean(named('sam@two.test')), named('sam@two.test').info.workos_invitation_id], [[`${INVITATIONS}/i-7/revoke`], true, undefined]);
  }
  store = createSchemaDb(twoOrganizations()); sent = [];
  during((sam) => { Object.assign(sam, { workos_user_id: 'w-1', updatedAt: later, info: { theirs: 1 } }); });
  await invitePerson(invitation({ workos: invitationService() }));
  assert.deepEqual([revoked(), named('sam@two.test').info], [[], { theirs: 1 }], 'and what they wrote stays');
});

test('a new record is taken back only by its id, while it is held, and when nothing else is on it', async () => {
  const idOf = () => named('sam@two.test').id;
  const link = (table, values) => () => { (store.tables[table] ??= []).push({ id: 9901, userId: idOf(), organizationId: 'own-org', ...values }); };
  // Every list the schema gives a person: a new one has to be looked at too
  const lists = Prisma.dmmf.datamodel.models.find(({ name }) => name === 'User').fields.filter(({ kind, isList }) => kind === 'object' && isList).map(({ name }) => name).sort();
  const cases = [
    ['nothing happened', () => {}, false],
    ['changed', () => { named('sam@two.test').updatedAt = new Date(5); }, true],
    ['signed in, in the same moment', () => { named('sam@two.test').workos_user_id = 'w-1'; }, true],
    ['organization_memberships', link('organization_memberships', { workos_membership_id: 'm-new', workos_role: 'member', status: 'active' }), true],
    ['projects', () => { store.tables.projects.push({ ...store.tables.projects[0], id: 9901, CreatedBy: idOf() }); }, true],
    ['permission_overrides', link('user_permission_overrides', { permissionId: 1 }), true],
    ['calendar_integrations', link('calendar_integrations', { provider: 'google' }), true],
    ['role_assignments', link('user_role_assignments', { organizationId: 'foreign-org', roleId: 1, assignedBy: 'someone', isActive: true }), true],
    ['another role in place of the given one', () => { store.tables.user_role_assignments.at(-1).assignedBy = 'someone'; }, true],
    ['the role was given anew', () => { store.tables.user_role_assignments.at(-1).assignedAt = new Date(5); }, true],
  ];
  assert.deepEqual(cases.map(([what]) => what).filter((what) => lists.includes(what)).sort(), lists);
  for (const appRoleId of [1, undefined]) for (const [what, happens, stays] of cases) {
    if (!appRoleId && / role in place|the role was/.test(what)) continue;
    store = createSchemaDb(twoOrganizations());
    const others = users().length;
    let id;
    answer = () => { id = idOf(); happens(); return { status: 422, message: 'x' }; };
    await assert.rejects(invitePerson(invitation({ workos: invitationService(), appRoleId })), InvitationNotSent);
    assert.equal(Boolean(named('sam@two.test')), stays, what);
    assert.equal(users().length, others + (stays ? 1 : 0), `${what}: nobody else is touched`);
    const steps = store.writes.filter(({ op }) => ['hold', 'really delete'].includes(op));
    assert.deepEqual(steps, [{ model: 'user', op: 'hold', args: { where: { id } } }, ...(stays ? [] : [{ model: 'user', op: 'really delete', args: { where: { id } } }])], what);
    if (stays) assert.equal(named('sam@two.test').info.invitedToOrganizationId, 'own-org', `${what}: still invited`);
    else assert.ok(!store.tables.user_role_assignments.some(({ userId }) => userId === id));
  }
  // One that was there before is never deleted
  store = createSchemaDb(twoOrganizations());
  await createUser(store.db, { ...bare('sam@two.test'), sub_organizationId: 1001 });
  answer = (method, path) => (method === 'POST' && path === INVITATIONS ? { status: 422, message: 'x' } : undefined);
  await assert.rejects(invitePerson(invitation({ workos: invitationService(), record: { ...named('sam@two.test') } })), InvitationNotSent);
  assert.deepEqual([Boolean(named('sam@two.test')), store.writes.some(({ op }) => op === 'really delete')], [true, false]);
});

test('not sent, and changed meanwhile or not to be undone: the record stays, and they can be invited again', async () => {
  const { $transaction } = store.db;
  for (const happens of [() => { named('sam@two.test').updatedAt = new Date(5); }, () => { named('sam@two.test').workos_user_id = 'w-1'; }, () => { store.db.$transaction = async () => { throw new Error('down'); }; }]) {
    store.tables.user = users().filter(({ email }) => email !== 'sam@two.test');
    answer = () => { happens(); return { status: 422, message: 'x' }; };
    await assert.rejects(invitePerson(invitation({ workos: invitationService() })), InvitationNotSent);
    store.db.$transaction = $transaction;
    assert.ok(named('sam@two.test'));
  }
  named('sam@two.test').info.invitedAt = new Date(Date.now() - 61000).toISOString();
  answer = undefined;
  assert.equal((await post('admin/users/invite', { ...INVITE, email: 'sam@two.test' })).status, 200);
});

test('each request has its own time limit', async (t) => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); });
  const { userManagement } = invitationService();
  await userManagement.sendInvitation({ email: 'sam@two.test' });
  await userManagement.listInvitations({ email: 'sam@two.test' });
  await userManagement.revokeInvitation('i-1').catch(() => {});
  assert.deepEqual(limits, [LIMITS.send, LIMITS.other, LIMITS.other]);
});

test('a failure of the service: one send, and only the own invitation of this moment is revoked', async () => {
  const failure = { status: 502, message: 'x' };
  assert.deepEqual(await failing(failure, [open()]), { sends: 1, looks: 1, revoked: [`${INVITATIONS}/i-9/revoke`] });
  const others = [open({ inviter_user_id: 'own-workos-user-2' }), open({ created_at: new Date(Date.now() - 600000).toISOString() }), open({ state: 'accepted' })];
  assert.deepEqual(await failing(failure, others), { sends: 1, looks: 2, revoked: [] });
  assert.deepEqual(await failing({ status: 422, code: 'x', message: 'x' }, [open()]), { sends: 1, looks: 0, revoked: [] }, 'a refusal made nothing');
});

// The routes
async function call(method, path, { body = {}, query = {}, cookies = {} }) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  await route[method]({ method, url: '/', query, body, headers: {}, cookies, orgContext: structuredClone(OWN_CONTEXT), platformAdmin: { userId: 'platform-1', accountId: 'platform-record' } }, res);
  return { status: res.statusCode, body: res.body };
}
const post = (path, body) => call('POST', path, { body });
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
  assert.deepEqual([again.status, again.body.error, mails().length], [400, 'An invitation has just been sent to this person. Wait a minute to send it again.', 1]);
});

test('an app role that does not exist or is not active is refused before anything is made or sent', async () => {
  const count = users().length;
  for (const appRoleId of ['x', { id: 1 }]) await assert.rejects(post('admin/users/invite', { ...INVITE, email: 'new@example.test', appRoleId }), { statusCode: 400 });
  for (const appRoleId of [2, 3]) for (const email of ['new@example.test', 'foreign-user@example.test', 'own-user-2@example.test']) {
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

// The sign-in callback, as the browser comes back from the sign-in service
const { getServerSideProps } = await import('../../src/pages/callback.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
const { decrypt } = await import('../../src/lib/crypto/index.js');
let cookies; // set by the last sign-in
let pickedAtSignIn; // the organization picked at the sign-in service
/** `others`: what the service answers to the other questions, as in `answer` */
async function signIn(user, others) {
  answer = (method, path) => (path === '/user_management/authenticate' ? { user: { object: 'user', first_name: 'N', last_name: 'N', email_verified: true, ...user }, organization_id: pickedAtSignIn, authentication_method: 'GoogleOAuth', access_token: token, refresh_token: 'r' } : others?.(method, path));
  const state = createSignInState();
  cookies = [];
  const { redirect } = await getServerSideProps({ query: { code: 'c', state }, req: { headers: { cookie: `${stateCookieName()}=${state}` } }, res: { setHeader: (_, value) => { cookies = [value].flat(); } } });
  return [redirect.destination, cookies.some((cookie) => /^(__Host-)?edbahn_session=[^;]+/.test(cookie))];
}
const FAILED = ['/?error=authentication_failed', false];
const UNPROVEN = ['/confirm-email', false];
const known = { id: 'own-workos-user', email: 'own-user@example.test' };

test('signing in: a new person, a known one, an invited one, one whose record was deleted', async () => {
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), ['/onboarding', true]);
  assert.equal(named('sam@two.test').workos_user_id, 'w-1');
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, info: { onboardingComplete: true } });
  assert.deepEqual(await signIn(known), ['/projects', true]);
  const asked = sent.filter(([method, path]) => method === 'GET' && path.endsWith('/organization_memberships')).map(([, , , search]) => search.get('limit'));
  assert.deepEqual([...new Set(asked)], ['100'], 'all memberships, not the first 10');
  await invitePerson(invitation({ email: 'pat@two.test', workos: service(async () => ({ id: 'i-1' })) }));
  assert.deepEqual(await signIn({ id: 'w-2', email: 'pat@two.test' }), ['/projects', true], 'invited');
  assert.deepEqual([named('pat@two.test').workos_user_id, named('pat@two.test').isActive], ['w-2', true]);
  named('sam@two.test').deletedAt = new Date();
  // As the shared client does: a deleted record is found only when asked for
  const { findUnique, findMany } = store.db.user;
  store.db.user.findUnique = async (args) => { const row = await findUnique(args); return row?.deletedAt ? null : row; };
  store.db.user.findMany = (args) => findMany({ ...args, where: { deletedAt: null, ...args.where } });
  for (const user of [{ id: 'w-1', email: 'sam@two.test' }, { id: 'w-9', email: 'Sam@two.test' }]) assert.deepEqual(await signIn(user), ['/?error=account_inactive', false]);
});

test('without a record there is no session, whichever step fails; a known person still gets in', async () => {
  const failingCalls = [['findUnique', 'the look-up'], ['findMany', 'the look-up in other capitals', (where) => !where.deletedAt], ['findMany', 'the look-up of a deleted record', (where) => where.deletedAt], ['create', 'the record']];
  for (const [call, what, isIt = () => true] of failingCalls) {
    store = createSchemaDb(twoOrganizations());
    const asBefore = store.db.user[call];
    store.db.user[call] = async (args) => { if (isIt(args.where)) throw new Error('refused'); return asBefore(args); };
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

// Two people can have been stored with one address in different capitals
const stored = (email, values) => users().push({ ...users()[0], id: `id-${email}`, username: email, email, workos_user_id: null, ...values });

test('an address: exactly as stored first, then in other capitals, and never a guess', async () => {
  const find = async (email) => (await findByAddress(store.db, email, { select: { email: true } }))?.email ?? null;
  stored('Sam@Two.test');
  assert.deepEqual([await find('Sam@Two.test'), await find('sam@two.test'), await find('SAM@TWO.TEST')], Array(3).fill('Sam@Two.test'));
  assert.deepEqual([await find('s_m@two.test'), await find('%@two.test'), await find('sam@two'), await find('nobody@two.test')], Array(4).fill(null), 'no pattern');
  stored('Mike@Two.test');
  assert.equal(await find('mi\u212ae@two.test'), null, 'a letter that only looks like a k');
  stored('a_b\\c%@Two.test');
  assert.equal(await find('A_b\\c%@two.test'), 'a_b\\c%@Two.test', 'the same signs in a real address');
  assert.equal(console.warn.mock.callCount(), 0);
  stored('SAM@two.test');
  assert.deepEqual([await find('sam@two.test'), await find('SAM@two.test')], [null, 'SAM@two.test']);
  assert.equal(console.warn.mock.callCount(), 1);
  assert.doesNotMatch(String(console.warn.mock.calls[0].arguments), /@/, 'the address stays out of the log');
});

test('a new address is stored in small letters, and so is the invitation sent', async () => {
  assert.equal(toAddress(' Sam.O@Two.Test '), 'sam.o@two.test');
  assert.equal(toAddress('mi\u212ae@two.test'), 'mi\u212ae@two.test');
  const made = await createUser(store.db, bare('Pat@Two.test'));
  assert.deepEqual([made.email, made.username], ['pat@two.test', 'pat']);
  assert.equal((await post('admin/users/invite', { ...INVITE, email: ' Sam@Two.test ' })).status, 200);
  assert.ok(named('sam@two.test'));
  assert.deepEqual(mails().map(([, , body]) => body.email), ['sam@two.test']);
});

test('somebody who has a record in other capitals is not invited again', async () => {
  stored('Sam@Two.test', { sub_organizationId: 1001, workos_user_id: 'w-1' });
  const { status, body } = await post('admin/users/invite', { ...INVITE, email: 'sam@two.test' });
  assert.deepEqual([status, body.error], [400, 'A user with this email already exists']);
  await inviteTeam({ ...invitation({ workos: invitationService() }), teamInvites: [{ email: 'SAM@two.test' }] });
  assert.equal(mails().length, 0);
  const errorFor = async (email) => (await post('admin/users/invite', { ...INVITE, email })).body.error;
  stored('Foreign@Two.test', { sub_organizationId: 1001 + SHIFT });
  assert.equal(await errorFor('foreign@two.test'), NOT_POSSIBLE, 'of another customer');
  stored('Pat@Two.test', { sub_organizationId: 1001 });
  stored('PAT@two.test', { sub_organizationId: 1001, workos_user_id: 'w-2' });
  assert.equal(await errorFor('PAT@two.test'), 'A user with this email already exists', 'as typed, one of two');
  assert.deepEqual([sent.filter(([method]) => method === 'POST').length, users().filter((row) => toAddress(row.email) === 'sam@two.test').length], [0, 1]);
});

test('signing in with an address that is stored in other capitals', async () => {
  stored('Sam@Two.test', { isActive: false, sub_organizationId: 1001, info: {} });
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), ['/projects', true]);
  assert.deepEqual([named('Sam@Two.test')?.workos_user_id, named('sam@two.test')], ['w-1', undefined], 'linked, and stored as it was');
  assert.deepEqual(await signIn({ id: 'w-1', email: 'Sam.New@Two.test' }), ['/projects', true]);
  assert.equal(named('sam.new@two.test')?.workos_user_id, 'w-1', 'a new address in small letters');
  stored('Pat@Two.test');
  stored('PAT@two.test');
  assert.deepEqual(await signIn({ id: 'w-2', email: 'pat@two.test' }), ['/onboarding', true]);
  assert.deepEqual([named('pat@two.test').workos_user_id, named('Pat@Two.test').workos_user_id, named('PAT@two.test').workos_user_id], ['w-2', null, null], 'neither of the two');
});

// A record can be linked to an account from before. `old`: what the service says of that one.
const EXISTS = { object: 'user', id: 'w-old', email: 'old@two.test' };
const GONE = { status: 404, code: 'entity_not_found', message: 'User not found: w-old, sam@two.test' };
const asked = () => sent.filter(([, path]) => path === '/user_management/users/w-old').length;
const NO_SESSION = '[sign-in] No session: the address is not proven yet.';
/** An invitation that this account accepted. The service names the organization by its own id */
const accepted = (values) => ({ object: 'invitation', id: 'i-5', email: 'sam@two.test', state: 'accepted', accepted_user_id: 'w-1', organization_id: 'own-workos-org', ...values });
const logged = () => ['log', 'error', 'warn'].flatMap((name) => console[name].mock.calls.map((one) => one.arguments.map(String).join(' ')));

test('a record of another account: linked over only when the address is verified and that account is gone', async () => {
  const REFUSED = [FAILED, 'w-old'];
  for (const [what, old, user, expected, asks, address = 'sam@two.test'] of [
    ['gone', GONE, {}, [['/projects', true], 'w-1'], 1],
    ['gone, in other capitals', GONE, { email: 'SAM@two.test' }, [['/projects', true], 'w-1'], 1],
    ['still there', EXISTS, {}, REFUSED, 1],
    ['still there, in other capitals', EXISTS, { email: 'SAM@two.test' }, REFUSED, 1],
    ['still there, stored in other capitals', EXISTS, {}, REFUSED, 1, 'Sam@Two.test'],
    ['a failure', { status: 500, message: 'x' }, {}, REFUSED, 1],
    ['a refused key', { status: 401, message: 'x' }, {}, REFUSED, 1],
    ['no answer', 'none', {}, REFUSED, 1],
    ['gone, not verified', GONE, { email_verified: false }, [UNPROVEN, 'w-old'], 0],
    ['gone, nothing said', GONE, { email_verified: undefined }, [UNPROVEN, 'w-old'], 0],
    ['gone, not verified, but invited', GONE, { email_verified: false, isInvited: true }, REFUSED, 0],
  ]) {
    const { isInvited, ...account } = user;
    store = createSchemaDb(twoOrganizations());
    stored(address, { workos_user_id: 'w-old', isActive: true, sub_organizationId: 1001 });
    sent = [];
    for (const name of ['log', 'error', 'warn']) console[name].mock.resetCalls();
    const says = (method, path) => {
      if (isInvited && path === INVITATIONS) return list([accepted()]);
      if (path !== '/user_management/users/w-old') return undefined;
      if (old === 'none') throw new DOMException('sam@two.test', 'TimeoutError');
      return old;
    };
    assert.deepEqual([await signIn({ id: 'w-1', email: 'sam@two.test', ...account }, says), named(address).workos_user_id], expected, what);
    assert.equal(asked(), asks, what);
    assert.equal(users().filter((row) => toAddress(row.email) === 'sam@two.test').length, 1, `${what}: no second record`);
    const lines = logged();
    assert.deepEqual(lines, [
      ...(isInvited ? ['[sign-in] Somebody arrived by their invitation, with an address that is not verified.'] : []),
      ...(expected[0] === UNPROVEN ? [NO_SESSION] : []),
      ...(expected === REFUSED ? ['[sign-in] No session: the record with this address belongs to another account.'] : []),
    ], what);
  }
  stored('pat@two.test', { workos_user_id: 'w-old', isActive: false, sub_organizationId: 1001 });
  assert.deepEqual(await signIn({ id: 'w-2', email: 'pat@two.test' }, (_, path) => (path.endsWith('/w-old') ? GONE : undefined)), ['/?error=account_inactive', false], 'switched off');
  assert.deepEqual([named('pat@two.test').isActive, named('pat@two.test').workos_user_id], [false, 'w-old']);
});

const UNVERIFIED = { id: 'w-1', email: 'sam@two.test', email_verified: false };
const ended = () => sent.filter(([, path]) => path === '/user_management/sessions/revoke').map(([, , body]) => body);
const signInInvited = async (invitations, user = {}) => signIn({ ...UNVERIFIED, ...user }, (method, path) => (path === INVITATIONS ? invitations() : undefined));

test('an address that is not verified: no record, no session, and the same answer whoever has the address', async () => {
  const seen = [];
  for (const [what, has] of [
    ['nobody', () => {}],
    ['somebody else', () => stored('sam@two.test', { workos_user_id: 'w-old', isActive: true })],
    ['somebody invited', () => stored('sam@two.test', { isActive: false, sub_organizationId: 1001, info: {} })],
    ['somebody invited, in other capitals', () => stored('Sam@Two.test', { isActive: false, sub_organizationId: 1001, info: {} })],
    ['somebody who never had an account', () => stored('sam@two.test', { isActive: true, sub_organizationId: 1001 })],
    ['somebody deleted', () => stored('sam@two.test', { deletedAt: new Date() })],
  ]) for (const email_verified of [false, undefined, null, 'true']) {
    store = createSchemaDb(twoOrganizations());
    has();
    const before = structuredClone(store.tables);
    sent = [];
    for (const name of ['log', 'error', 'warn']) console[name].mock.resetCalls();
    assert.deepEqual(await signIn({ ...UNVERIFIED, email_verified }), UNPROVEN, what);
    assert.deepEqual(store.tables, before, `${what}: nothing is written`);
    const kept = cookies.filter((cookie) => !/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(cookie));
    assert.deepEqual([cookies.length > 2, kept.map((cookie) => cookie.split('=')[0])], [true, ['edbahn_arrival']], 'every cookie of a session is taken away');
    assert.deepEqual(ended(), [{ session_id: 'session-1' }], 'nor is there one at the service any more');
    seen.push([sent.map(([method, path]) => `${method} ${path}`), logged()]);
  }
  for (const one of seen) assert.deepEqual(one, [['POST /user_management/authenticate', 'GET /user_management/organization_memberships', `GET ${INVITATIONS}`, 'POST /user_management/sessions/revoke'], [NO_SESSION]]);
});

test('an address that is not verified is no matter for somebody whose record is their own', async () => {
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, info: { onboardingComplete: true } });
  assert.deepEqual(await signIn({ ...known, email_verified: false }), ['/projects', true]);
  assert.deepEqual(logged(), ['[sign-in] Somebody with a record arrived with an address that is not verified.'], 'counted, without who it was');
  assert.ok(!sent.some(([, path]) => path === INVITATIONS || path.endsWith('/revoke')));
  assert.deepEqual([await signIn(known), logged().length], [['/projects', true], 1]);
});

test('an address that is not verified: an invitation that this account accepted proves it', async () => {
  const organization = (id) => store.tables.organizations.find((one) => one.id === id);
  for (const [what, invitations, expected, prepare = () => {}] of [
    ['theirs', [accepted()], 'in'],
    ['theirs, sent to other capitals', [accepted({ email: 'Sam@Two.test' })], 'in'],
    ['theirs, among others', [accepted({ state: 'revoked' }), accepted({ accepted_user_id: 'w-2' }), accepted()], 'in'],
    ['none', [], UNPROVEN],
    ['still open', [accepted({ state: 'pending', accepted_user_id: null })], UNPROVEN],
    ['still open, with an account', [accepted({ state: 'pending' })], UNPROVEN],
    ['accepted by another account', [accepted({ accepted_user_id: 'w-2' })], UNPROVEN],
    ['accepted by nobody known', [accepted({ accepted_user_id: null })], UNPROVEN],
    ['to another address', [accepted({ email: 'pat@two.test' })], UNPROVEN],
    ['of no organization', [accepted({ organization_id: null })], UNPROVEN],
    ['of an organization we don\'t know', [accepted({ organization_id: 'their-own' })], UNPROVEN],
    ['of one that is switched off', [accepted()], UNPROVEN, () => { organization('own-org').status = 'inactive'; }],
    ['of one that was deleted', [accepted()], UNPROVEN, () => { organization('own-org').deletedAt = new Date(); }],
  ]) {
    for (const isExact of [true, false]) {
      store = createSchemaDb(twoOrganizations());
      const address = isExact ? 'sam@two.test' : 'Sam@Two.test';
      stored(address, { isActive: false, sub_organizationId: 1001, info: {} });
      prepare();
      sent = [];
      const came = await signInInvited(() => list(invitations));
      assert.deepEqual(came, expected === 'in' ? ['/projects', true] : expected, what);
      assert.deepEqual([named(address).workos_user_id, named(address).isActive], expected === 'in' ? ['w-1', true] : [null, false], what);
      const [[, , , query], ...more] = sent.filter(([, path]) => path === INVITATIONS);
      assert.deepEqual([query.get('email'), query.get('limit'), more.length], ['sam@two.test', '100', expected === 'in' ? 1 : 0], 'one question for all of them, and one more for who comes in');
      assert.equal(ended().length, expected === 'in' ? 0 : 1, what);
    }
  }
});

test('an invitation that can\'t be looked up lets nobody in, and neither does a session that can\'t be ended', async () => {
  stored('sam@two.test', { isActive: false, sub_organizationId: 1001, info: {} });
  for (const [what, invitations] of [
    ['a failure', () => ({ status: 500, message: 'sam@two.test' })],
    ['a refused key', () => ({ status: 401, message: 'sam@two.test' })],
    ['no answer', () => { throw new DOMException('sam@two.test', 'TimeoutError'); }],
    ['an answer that says nothing', () => ({ object: 'list' })],
  ]) {
    sent = [];
    assert.deepEqual([await signInInvited(invitations), named('sam@two.test').workos_user_id, users().length], [FAILED, null, 5], what);
    assert.equal(ended().length, 0, `${what}: they can try again`);
  }
  store.db.organizations.findMany = async () => { throw new Error('sam@two.test'); };
  assert.deepEqual(await signInInvited(() => list([accepted()])), FAILED, 'the organization');
  store = createSchemaDb(twoOrganizations());
  const usualAnswer = () => signIn(UNVERIFIED, (method, path) => (path.endsWith('/sessions/revoke') ? { status: 500, message: 'sam@two.test' } : undefined));
  assert.deepEqual([await usualAnswer(), named('sam@two.test')], [UNPROVEN, undefined]);
  assert.ok(logged().includes('[sign-in] A session at the sign-in service could not be ended: 500'), logged().join('\n'));
  assert.doesNotMatch(logged().join('\n'), /@/, 'no address in a log');
});

test('a person found by their own account notices nothing, also when another record has the address', async () => {
  Object.assign(users()[0], { workos_user_id: known.id, email: 'before@two.test', info: { onboardingComplete: true } });
  stored(known.email, { workos_user_id: 'w-old' });
  const { update } = store.db.user;
  // The address belongs to the other record, so the database refuses it for this one
  store.db.user.update = async (args) => { if (args.data.email === known.email) throw Object.assign(new Error('refused'), { code: 'P2002', meta: { target: ['email'] } }); return update(args); };
  for (const email_verified of [true, false]) {
    assert.deepEqual(await signIn({ ...known, email_verified }), ['/projects', true]);
    assert.deepEqual([asked(), named(known.email).workos_user_id, named('before@two.test').workos_user_id], [0, 'w-old', known.id]);
  }
});

// Switching off, from the organization's own screen and from the console
const SWITCHES = { 'admin/users/[id]/index': (id) => ({ id }), 'internal/organizations/[id]/users/[userId]': (userId) => ({ id: 'own-org', userId }) };
const switching = async (path, isActive, more = {}) => {
  const { status, body } = await call('PUT', path, { query: SWITCHES[path](named('sam@two.test').id), body: { isActive, ...more } });
  assert.equal(status, 200, JSON.stringify(body));
};
const comesIn = async () => { sent = []; const [to] = await signIn({ id: 'w-1', email: 'sam@two.test' }); return to; };
const invite = async () => {
  store = createSchemaDb(twoOrganizations());
  await invitePerson(invitation({ subOrganizationId: 1001, workos: service(async () => ({ id: 'i-1' })) }));
  sent = [];
  answer = (method, path) => (path === INVITATIONS && method === 'GET' ? list([open({ id: 'i-1' }), open({ id: 'i-2', state: 'accepted' }), open({ id: 'i-3' })]) : { object: 'invitation', id: 'x' });
};
const NOBODY = '/?error=account_inactive';

for (const path of Object.keys(SWITCHES)) {
  test(`${path}: somebody switched off before their first sign-in stays out until switched on again`, async () => {
    await invite();
    const { info } = named('sam@two.test');
    await switching(path, true);
    assert.deepEqual(revoked(), []);
    await switching(path, false);
    const [[, , , query]] = sent.filter(([method, asks]) => method === 'GET' && asks === INVITATIONS);
    assert.deepEqual([query.get('email'), query.get('organization_id')], ['sam@two.test', OWN_CONTEXT.workosOrgId]);
    assert.deepEqual(revoked(), [`${INVITATIONS}/i-1/revoke`, `${INVITATIONS}/i-3/revoke`], 'only the open ones');
    const { switchedOffAt, switchedOffBy, ...rest } = named('sam@two.test').info;
    assert.ok(Date.parse(switchedOffAt) > 0);
    assert.equal(switchedOffBy, path.startsWith('internal') ? 'platform' : undefined);
    assert.deepEqual(rest, info, 'the rest of the info stays');
    await switching(path, false, { firstName: 'New' });
    assert.deepEqual([await comesIn(), named('sam@two.test').isActive, named('sam@two.test').workos_user_id ?? null], [NOBODY, false, null]);
    await switching(path, true);
    assert.deepEqual(named('sam@two.test').info, info);
    assert.deepEqual([await comesIn(), named('sam@two.test').workos_user_id], ['/projects', 'w-1']);
  });

  test(`${path}: a new name for an invited person is no switching off`, async () => {
    await invite();
    // The console sends "off" only when somebody switched it
    await switching(path, path.startsWith('internal') ? undefined : false, { firstName: 'New' });
    assert.deepEqual([sent.length, named('sam@two.test').firstName, 'switchedOffAt' in named('sam@two.test').info], [0, 'New', false]);
    assert.equal(await comesIn(), '/projects');
  });

  test(`${path}: when the service fails the person stays out; somebody who signed in before gets a note only in the owner console`, async () => {
    await invite();
    await switching(path, true);
    answer = () => ({ status: 422, code: 'x', message: 'sam@two.test' });
    await switching(path, false);
    assert.ok(named('sam@two.test').info.switchedOffAt);
    assert.doesNotMatch(logged().join(), /@/);
    assert.equal(await comesIn(), NOBODY);
    await invite();
    Object.assign(named('sam@two.test'), { workos_user_id: 'w-1', isActive: true });
    const { info } = named('sam@two.test');
    // An organization switches their membership off too, and that is at the sign-in service
    if (!path.startsWith('internal')) {
      const { status } = await call('PUT', path, { query: { id: named('sam@two.test').id }, body: { isActive: false } });
      assert.deepEqual([status, named('sam@two.test').isActive, named('sam@two.test').info], [502, true, info]);
      answer = () => list([]);
    }
    await switching(path, false);
    const { switchedOffAt, switchedOffBy, ...rest } = named('sam@two.test').info;
    assert.deepEqual([rest, named('sam@two.test').isActive], [info, false]);
    assert.deepEqual([Boolean(switchedOffAt), switchedOffBy], path.startsWith('internal') ? [true, 'platform'] : [false, undefined]);
    assert.ok(!sent.some(([, asks]) => asks.startsWith(INVITATIONS)));
  });
}

test('deactivating an invited person counts as switching off, whatever the state was', async () => {
  await invite();
  const { status } = await call('DELETE', 'admin/users/[id]/index', { query: { id: named('sam@two.test').id } });
  assert.deepEqual([status, revoked().length, await comesIn(), named('sam@two.test').isActive], [200, 2, NOBODY, false]);
});

test('who the owner console switched off before their first sign-in is not let in by their organization', async () => {
  for (const isFirstOn of [true, false]) {
    await invite();
    const [CONSOLE, ADMIN] = ['internal/organizations/[id]/users/[userId]', 'admin/users/[id]/index'];
    if (isFirstOn) await switching(CONSOLE, true);
    await switching(CONSOLE, false);
    const { id, info } = named('sam@two.test');
    const refused = await call('PUT', ADMIN, { query: { id }, body: { isActive: true } });
    assert.deepEqual([refused.status, refused.body.error], [403, 'This account was switched off by EDWIND. Please contact support.']);
    sent = [];
    const again = await call('POST', 'admin/users/invite', { body: { email: 'sam@two.test', role: 'member' } });
    assert.deepEqual([again.status, again.body.error, sent.length], [400, 'This account was switched off by EDWIND. Please contact support.', 0]);
    assert.deepEqual([await comesIn(), named('sam@two.test').isActive, named('sam@two.test').info], [NOBODY, false, info]);
    // Deactivating them there as well doesn't take the note away
    await call('DELETE', ADMIN, { query: { id } });
    assert.equal(named('sam@two.test').info.switchedOffBy, 'platform');
    // Who did it is enough, also without the time
    delete named('sam@two.test').info.switchedOffAt;
    assert.equal(await comesIn(), NOBODY);
    await switching(CONSOLE, true);
    assert.equal(await comesIn(), '/projects');
  }
});

test('somebody who is switched off at the very moment of their first sign-in stays out', async () => {
  await invite();
  Object.assign(named('sam@two.test'), { updatedAt: new Date(1000) });
  const { findUnique } = store.db.user;
  store.db.user.findUnique = async (args) => {
    const row = await findUnique(args);
    if (args.where.email && row) Object.assign(named('sam@two.test'), { updatedAt: new Date(2000), info: { switchedOffAt: 'now' } });
    return row;
  };
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), FAILED);
  assert.deepEqual([named('sam@two.test').isActive, named('sam@two.test').workos_user_id ?? null], [false, null]);
});

test('two tabs at a first sign-in: the second one gets in too, but only with a record of its own account', async () => {
  for (const [linkedTo, isActive, expected] of [['w-1', true, ['/projects', true]], ['w-1', false, FAILED], ['w-2', true, FAILED]]) {
    await invite();
    Object.assign(named('sam@two.test'), { updatedAt: new Date(1000) });
    const { findUnique } = store.db.user;
    store.db.user.findUnique = async (args) => {
      const row = await findUnique(args);
      if (args.where.email && row) Object.assign(named('sam@two.test'), { updatedAt: new Date(2000), workos_user_id: linkedTo, isActive });
      return row;
    };
    assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), expected, `${linkedTo} ${isActive}`);
  }
});

test('the other tab was first, between the two look-ups: the record is their own', async () => {
  for (const [linkedTo, email, email_verified, expected] of [
    ['w-1', 'sam@two.test', true, ['/projects', true]],
    ['w-1', 'SAM@two.test', true, ['/projects', true]],
    ['w-1', 'SAM@two.test', false, ['/projects', true]],
    ['w-2', 'sam@two.test', true, FAILED],
  ]) {
    await invite();
    const { findUnique } = store.db.user;
    store.db.user.findUnique = async (args) => {
      const row = await findUnique(args);
      if (args.where.workos_user_id && !row) Object.assign(named('sam@two.test'), { workos_user_id: linkedTo, isActive: true });
      return row;
    };
    const theirs = (method, path) => (path === INVITATIONS ? list([accepted()]) : undefined);
    assert.deepEqual(await signIn({ id: 'w-1', email, email_verified }, theirs), expected, `${linkedTo} ${email}`);
    assert.equal(named('sam@two.test').workos_user_id, linkedTo);
  }
});

// A new invitation for somebody who never signed in
const AGAIN = { email: 'sam@two.test', role: 'member' };
const earlier = async () => { await invite(); Object.assign(named('sam@two.test'), { firstName: 'Sam', lastName: 'Two', name: 'Sam Two' }); named('sam@two.test').info.invitedAt = new Date(Date.now() - 61000).toISOString(); };

test('a new invitation takes the place of the open one, and changes only what is given', async () => {
  await earlier();
  const STORED = 'Sam@Two.test';
  Object.assign(named('sam@two.test'), { email: STORED, sub_organizationId: 1002 }).info.bio = 'kept';
  const before = structuredClone(named(STORED));
  const usualAnswer = answer;
  answer = (method, path) => (method === 'POST' && path === INVITATIONS ? open({ id: 'i-new' }) : usualAnswer(method, path));
  const { status, body } = await post('admin/users/invite', { ...AGAIN, email: 'SAM@two.test', firstName: '', lastName: '', sub_organizationId: null, appRoleId: null });
  assert.deepEqual([status, body.user?.id, mails().map(([, , { email }]) => email)], [200, before.id, [STORED]], JSON.stringify(body));
  assert.deepEqual(sent.map(([method, path]) => `${method} ${path.replace(INVITATIONS, '')}`), ['GET ', 'POST /i-1/revoke', 'POST /i-3/revoke', 'POST '], 'first the open ones, then the new one');
  const { info } = named(STORED);
  assert.deepEqual({ ...named(STORED), info: 0, updatedAt: 0 }, { ...before, info: 0, updatedAt: 0 });
  assert.deepEqual([info.workos_invitation_id, info.bio], ['i-new', 'kept']);
  assert.ok(Date.parse(info.invitedAt) > Date.parse(before.info.invitedAt));
  assert.equal(await comesIn(), '/projects');
});

test('a new invitation with a name, a place and a role', async () => {
  await earlier();
  store.tables.system_roles = [{ id: 1, slug: 'viewer', isActive: true }, { id: 3, slug: 'editor', isActive: true }];
  store.tables.user_role_assignments.push({ id: 77, userId: named('sam@two.test').id, organizationId: 'own-org', roleId: 1, isActive: false });
  const { status, body } = await post('admin/users/invite', { ...AGAIN, firstName: 'New', lastName: 'Name', sub_organizationId: 1002, appRoleId: 3 });
  assert.equal(status, 200, JSON.stringify(body));
  const { name, sub_organizationId, id } = named('sam@two.test');
  assert.deepEqual([name, sub_organizationId], ['New Name', 1002]);
  assert.deepEqual(store.tables.user_role_assignments.filter(({ userId }) => userId === id).map(({ roleId, isActive }) => [roleId, isActive]), [[3, true]]);
});

test('no new invitation: just sent, switched off, signed in before, of another customer', async () => {
  for (const [values, status, error] of [
    [{ info: { invitedAt: new Date().toISOString() } }, 400, 'An invitation has just been sent to this person. Wait a minute to send it again.'],
    [{ info: { switchedOffAt: 'then' } }, 400, 'This person is switched off. Switch them on first.'],
    [{ workos_user_id: 'w-1' }, 400, 'A user with this email already exists'],
    [{ sub_organizationId: 1001 + SHIFT }, 400, NOT_POSSIBLE],
    [{ sub_organizationId: null }, 400, NOT_POSSIBLE],
  ]) {
    await earlier();
    Object.assign(named('sam@two.test'), values);
    const before = structuredClone(named('sam@two.test'));
    const answered = await post('admin/users/invite', AGAIN);
    assert.deepEqual([answered.status, answered.body.error, sent.length, named('sam@two.test')], [status, error, 0, before], JSON.stringify(values));
  }
});

test('a new invitation that fails leaves the record as it was', async () => {
  const LATER = 'The invitation could not be sent. Try again in a few minutes.';
  for (const [what, fails, expected, sends, roleId] of [
    ['the open ones cannot be read', (method, path) => method === 'GET' && path === INVITATIONS, [500, LATER], 0],
    ['an open one cannot be revoked', (_, path) => path.endsWith('/revoke'), [500, LATER], 0],
    ['it is not sent', (method, path) => method === 'POST' && path === INVITATIONS, [500, LATER], 1],
    ['it is not sent, and they had a role', (method, path) => method === 'POST' && path === INVITATIONS, [500, LATER], 1, 2],
  ]) {
    await earlier();
    store.tables.system_roles = [{ id: 1, slug: 'viewer', isActive: true }, { id: 2, slug: 'editor', isActive: true }];
    const roles = () => store.tables.user_role_assignments.filter(({ userId }) => userId === named('sam@two.test').id).map(({ roleId, assignedBy, isActive }) => [roleId, assignedBy, isActive]);
    if (roleId) store.tables.user_role_assignments.push({ id: 78, userId: named('sam@two.test').id, organizationId: 'own-org', roleId, assignedBy: 'someone', isActive: false });
    const had = roles();
    const before = structuredClone(named('sam@two.test'));
    const usualAnswer = answer;
    answer = (method, path) => (fails(method, path) ? { status: 503, message: 'x' } : usualAnswer(method, path));
    const { status, body } = await post('admin/users/invite', { ...AGAIN, firstName: 'New', lastName: 'Name', sub_organizationId: 1002, appRoleId: 1 });
    assert.deepEqual([status, body.error], expected, what);
    assert.deepEqual([mails().length, { ...named('sam@two.test'), updatedAt: 0 }], [sends, { ...before, updatedAt: 0 }], what);
    assert.deepEqual(roles(), had, what);
    assert.equal(sent.filter(([method, path]) => method === 'GET' && path === INVITATIONS).length, sends ? 2 : 1, `${what}: only what may have been sent is looked for`);
  }
  for (const meanwhile of [{ workos_user_id: 'w-1' }, { updatedAt: new Date(5) }]) {
    await earlier();
    const { update } = store.db.user;
    store.db.user.update = async (args) => { Object.assign(named('sam@two.test'), meanwhile); return update(args); };
    const { status, body } = await post('admin/users/invite', AGAIN);
    assert.deepEqual([status, body.error, sent.length], [409, 'This person was changed at the same moment. Try again.', 0], 'signed in, invited or switched off meanwhile: the invitation of that moment stays');
  }
});

test('a new invitation that fails, and somebody changed the person or their app role meanwhile: that stays', async () => {
  const { default: appRole } = await import('../../src/pages/api/admin/users/[id]/app-role.js');
  const give = (roleId, by = OWN_CONTEXT.userId) => async () => {
    const res = makeRes();
    await appRole.PUT({ method: 'PUT', query: { id: named('sam@two.test').id }, body: { roleId }, orgContext: { ...OWN_CONTEXT, userId: by } }, res);
    assert.equal(res.statusCode, 200);
  };
  const long = new Date(0);
  const change = (values) => () => { Object.assign(named('sam@two.test'), { updatedAt: new Date(Date.now() + 5000), ...values }); };
  const theirs = () => store.tables.user_role_assignments.filter(({ userId }) => userId === named('sam@two.test').id);
  for (const had of [2, undefined]) {
    const before = had ? [[had, 'someone', long]] : [];
    for (const [what, happens, roles, name] of [
      ['nothing happened', () => {}, before, 'Sam Two'],
      ['another role', give(3), [[3, OWN_CONTEXT.userId, 'now']], 'Sam Two'],
      ['the same role, given by somebody else', give(1, 'other-admin'), [[1, 'other-admin', 'now']], 'Sam Two'],
      ['the same role, given anew by who invites', give(1), [[1, OWN_CONTEXT.userId, 'now']], 'Sam Two'],
      ['no role any more', give(null), [], 'Sam Two'],
      ['the same role, switched off', () => { theirs().find(({ organizationId }) => organizationId === 'own-org').isActive = false; }, [[1, OWN_CONTEXT.userId, 'now']], 'Sam Two'],
      ['the person was changed', change({ name: 'Their Own' }), [[1, OWN_CONTEXT.userId, 'now']], 'Their Own'],
      ['the person signed in', () => { Object.assign(named('sam@two.test'), { workos_user_id: 'w-1', name: 'Their Own' }); }, [[1, OWN_CONTEXT.userId, 'now']], 'Their Own'],
    ]) {
      await earlier();
      store.tables.system_roles = [1, 2, 3].map((id) => ({ id, slug: `role-${id}`, name: `Role ${id}`, isActive: true }));
      if (had) store.tables.user_role_assignments.push({ id: 78, userId: named('sam@two.test').id, organizationId: 'own-org', roleId: had, assignedBy: 'someone', isActive: true, assignedAt: long });
      const elsewhere = { id: 79, userId: named('sam@two.test').id, organizationId: 'foreign-org', roleId: 1, assignedBy: OWN_CONTEXT.userId, isActive: true, assignedAt: long };
      store.tables.user_role_assignments.push({ ...elsewhere });
      const usualAnswer = answer;
      answer = async (method, path) => {
        if (method !== 'POST' || path !== INVITATIONS) return usualAnswer?.(method, path);
        assert.equal(theirs().find(({ organizationId }) => organizationId === 'own-org').roleId, 1, 'given before the email goes out');
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        await happens();
        return { status: 422, message: 'x' };
      };
      await post('admin/users/invite', { ...AGAIN, firstName: 'New', lastName: 'Name', appRoleId: 1 });
      assert.equal(mails().length, 1);
      assert.deepEqual(theirs().filter(({ organizationId }) => organizationId === 'own-org').map(({ roleId, assignedBy, assignedAt }) => [roleId, assignedBy, +assignedAt ? 'now' : assignedAt]), roles, `${what}, and they had ${had}`);
      assert.deepEqual(theirs().find(({ organizationId }) => organizationId === 'foreign-org'), elsewhere);
      assert.equal(named('sam@two.test').name, name, what);
    }
  }
});

test('a new invitation and a change of the app role take turns: the person is held before anything is read', async () => {
  const { default: appRole } = await import('../../src/pages/api/admin/users/[id]/app-role.js');
  await earlier();
  const { id } = named('sam@two.test');
  const transactions = stepsOfTransactions(store.db);
  for (const roleId of [1, null]) await appRole.PUT({ method: 'PUT', query: { id }, body: { roleId }, orgContext: OWN_CONTEXT }, makeRes());
  assert.equal((await post('admin/users/invite', { ...AGAIN, appRoleId: 1 })).status, 200);
  assert.equal(transactions.length, 3);
  for (const [first, ...rest] of transactions) {
    assert.deepEqual(first, ['SELECT "id" FROM "users" WHERE "id" = ? FOR UPDATE', [id]]);
    assert.ok(rest.some(([what]) => /^user_role_assignments\.(upsert|deleteMany)$/.test(what)));
  }
});

test('an organization that is switched off: nobody comes in for the first time until it is on again', async () => {
  const [own] = store.tables.organizations;
  for (const isActive of [false, true]) {
    await invite();
    Object.assign(named('sam@two.test'), { isActive });
    const before = { ...structuredClone(named('sam@two.test')), workos_user_id: null };
    named('sam@two.test').workos_user_id = null;
    const organization = store.tables.organizations.find(({ id }) => id === own.id);
    organization.status = 'inactive';
    assert.deepEqual([await comesIn(), named('sam@two.test')], [NOBODY, before], 'nothing changes in the record');
    for (const status of ['active', null]) {
      Object.assign(named('sam@two.test'), before);
      organization.status = status;
      assert.equal(await comesIn(), '/projects', String(status));
      Object.assign(named('sam@two.test'), before);
    }
  }
  await invite();
  store.tables.organizations.find(({ id }) => id === own.id).deletedAt = new Date();
  assert.deepEqual([await comesIn(), named('sam@two.test').workos_user_id ?? null], [NOBODY, null], 'a deleted organization is off too');

  await invite();
  Object.assign(named('sam@two.test'), { workos_user_id: 'w-1', isActive: true });
  store.tables.organizations[0].status = 'inactive';
  assert.equal(await comesIn(), NOBODY, 'somebody who signed in before, also when they are switched on themselves');
  assert.ok(cookies.some((one) => /^(__Host-)?edbahn_session=;.*Max-Age=0/.test(one)), 'an older session in this browser ends too');
});

test('signing in leads to an organization that is on: the picked one, the one on the record, a membership', async () => {
  const ADMIN = 'user_PLATFORMADMIN';
  process.env.PLATFORM_ADMIN_USER_IDS = ADMIN;
  const OWN = 'own-workos-org';
  const FOREIGN = 'foreign-workos-org';
  for (const [what, { picked, record = null, member = [], over = [], off = [], deleted = [], rows = [], other = [], answers = true, id = known.id }, expected] of [
    ['picked', { picked: FOREIGN, record: 1001, member: [OWN, FOREIGN] }, 'foreign-org'],
    ['on the record', { record: 1001, member: [FOREIGN, OWN] }, 'own-org'],
    ['the first membership', { member: [FOREIGN, OWN] }, 'foreign-org'],
    ['the picked one is off', { picked: FOREIGN, record: 1001, member: [OWN, FOREIGN], off: ['foreign-org'] }, 'own-org'],
    ['the one on the record is off', { record: 1001, member: [OWN, FOREIGN], off: ['own-org'] }, 'foreign-org'],
    ['the first membership is off', { member: [OWN, FOREIGN], off: ['own-org'] }, 'foreign-org'],
    ['all are off', { picked: OWN, record: 1001, member: [OWN, FOREIGN], off: ['own-org', 'foreign-org'] }, NOBODY],
    ['the only one is off, and not a membership any more', { record: 1001, off: ['own-org'] }, NOBODY],
    ['all are off, a platform admin', { record: 1001, member: [OWN], off: ['own-org'], id: ADMIN }, 'own-org'],
    ['the only one is deleted', { member: [OWN], deleted: ['own-org'], rows: [['own-org', 'active']] }, NOBODY],
    ['the only one is deleted, and they were never here', { member: [OWN], deleted: ['own-org'] }, null],
    ['the only one is deleted, and on the record', { record: 1001, member: [OWN], deleted: ['own-org'] }, NOBODY],
    ['the picked one is deleted', { picked: OWN, member: [OWN, FOREIGN], deleted: ['own-org'] }, 'foreign-org'],
    ['one is deleted, the other off', { member: [OWN, FOREIGN], deleted: ['own-org'], off: ['foreign-org'] }, NOBODY],
    ['one is deleted, the other off, a platform admin', { member: [OWN, FOREIGN], deleted: ['own-org'], off: ['foreign-org'], id: ADMIN }, 'foreign-org'],
    ['the only one is deleted, a platform admin', { member: [OWN], deleted: ['own-org'], id: ADMIN }, null],
    ['none', {}, null],
    ['the picked one ended', { picked: FOREIGN, record: 1001, member: [OWN], over: [FOREIGN] }, 'own-org'],
    ['the one on the record ended', { record: 1001, member: [FOREIGN], over: [OWN] }, 'foreign-org'],
    ['the only one ended', { over: [OWN] }, NOBODY],
    ['the only one ended, and is on the record', { picked: OWN, record: 1001, over: [OWN] }, NOBODY],
    ['the only one ended, a platform admin', { record: 1001, over: [OWN], id: ADMIN }, null],
    ['one ended, the other is off', { member: [FOREIGN], over: [OWN], off: ['foreign-org'] }, NOBODY],
    ['ended here just now, and the answer is from before', { record: 1001, member: [OWN], rows: [['own-org', 'inactive', new Date()]] }, NOBODY],
    ['ended here long ago, and on again there', { record: 1001, member: [OWN], rows: [['own-org', 'inactive']] }, 'own-org'],
    ['switched off there, and our row is from just now', { record: 1001, other: [[OWN, 'inactive']], rows: [['own-org', 'active', new Date()]] }, NOBODY],
    ['invited there, not accepted yet', { other: [[OWN, 'pending']] }, null],
    ['invited there, not accepted yet, and on the record', { record: 1001, other: [[OWN, 'pending']] }, 'own-org'],
    ['not listed any more', { record: 1001, rows: [['own-org', 'active']] }, NOBODY],
    ['not listed any more, the other one is', { record: 1001, member: [FOREIGN], rows: [['own-org', 'active']] }, 'foreign-org'],
    ['no answer: as it was', { answers: false, rows: [['foreign-org', 'active'], ['own-org', 'inactive']] }, 'foreign-org'],
    ['no answer, and it ended before', { answers: false, record: 1001, rows: [['own-org', 'inactive']] }, NOBODY],
  ]) {
    for (const isListed of over.length > 0 ? [true, false] : [true]) { // whether the service lists the ones that ended
      store = createSchemaDb(twoOrganizations());
      store.tables.organization_memberships = [...rows, ...(isListed ? [] : over.map((one) => [one.replace('workos-', ''), 'active']))]
        .map(([organizationId, status, updatedAt = new Date(0)], index) => ({ id: `r-${index}`, userId: users()[0].id, organizationId, workos_membership_id: `m-${organizationId.replace('-org', '-workos-org')}`, workos_role: 'admin', status, updatedAt }));
      const before = structuredClone(store.tables.organization_memberships);
      Object.assign(users()[0], { workos_user_id: id, email: known.email, sub_organizationId: record, info: { onboardingComplete: true } });
      for (const one of off) store.tables.organizations.find((row) => row.id === one).status = 'inactive';
      for (const one of deleted) store.tables.organizations.find((row) => row.id === one).deletedAt = new Date();
      const memberships = [...member.map((one) => [one, 'active']), ...(isListed ? over.map((one) => [one, 'inactive']) : []), ...other]
        .map(([one, status]) => ({ object: 'organization_membership', id: `m-${one}`, user_id: id, organization_id: one, status, role: { slug: 'admin' } }));
      pickedAtSignIn = picked;
      const [to, isSignedIn] = await signIn({ ...known, id }, (_, path) => (path.endsWith('/organization_memberships') ? (answers ? list(memberships) : { status: 503, message: 'x' }) : undefined));
      if (!answers) assert.deepEqual(store.tables.organization_memberships, before, 'nothing is taken for ended');
      const chosen = cookies.map((cookie) => cookie.match(/^edwind_current_org=([^;]+)/)?.[1]).find(Boolean);
      assert.deepEqual([to, isSignedIn, chosen ? decrypt(decodeURIComponent(chosen)).organizationId : null], expected === NOBODY ? [NOBODY, false, null] : ['/projects', true, expected], `${what}${isListed ? '' : ', and not listed'}`);
    }
  }
  pickedAtSignIn = undefined;
});

test('a log names a status or a code, never the address in a message', async () => {
  const refusal = { status: 422, code: 'email_refused', message: 'sam@two.test is refused' };
  for (const [what, act] of [
    ['an invitation', () => post('admin/users/invite', { ...INVITE, email: 'sam@two.test' })],
    ['a team invitation', () => inviteTeam({ ...invitation({ workos: invitationService() }), teamInvites: [{ email: 'sam@two.test' }] })],
  ]) {
    console.error.mock.resetCalls();
    answer = (method) => (method === 'POST' ? refusal : undefined);
    await act();
    assert.match(logged().join(), /: 422 email_refused$/, what);
    assert.doesNotMatch(logged().join(), /@/, what);
  }
  console.error.mock.resetCalls();
  refuseRecords('P1001');
  await createUserAtSignIn(store.db, { id: 'w-1', email: 'sam@two.test' });
  assert.match(logged().join(), /: P1001$/);

  await invite();
  console.error.mock.resetCalls();
  store.db.user.update = async () => { throw Object.assign(new Error('sam@two.test is refused'), { code: 'P1001' }); };
  assert.deepEqual(await signIn({ id: 'w-1', email: 'sam@two.test' }), FAILED);
  assert.deepEqual(logged(), ['Database sync error: P1001']);
});

test('refreshing the own details keeps the address, or stores a new one in small letters', async () => {
  Object.assign(users()[0], { workos_user_id: known.id, email: 'Sam@Two.test' });
  for (const [given, expected] of [['sam@two.test', 'Sam@Two.test'], ['Sam.New@Two.test', 'sam.new@two.test']]) {
    answer = (_, path) => (path === `/user_management/users/${known.id}` ? { object: 'user', id: known.id, email: given, email_verified: true } : undefined);
    const { status, body } = await call('POST', 'auth/refresh-user', { cookies: { workos_user_id: known.id } });
    assert.deepEqual([status, users()[0].email], [200, expected], JSON.stringify(body));
  }
});

test('who has an onboarding of their own to go on with still comes in, also when its membership ended', async () => {
  store = createSchemaDb(twoOrganizations());
  const onboarding = { state: 'started', startedAt: new Date(0).toISOString(), organizationId: 'own-org' };
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, sub_organizationId: null, info: { onboardingComplete: false, onboarding } });
  store.tables.organization_memberships = [{ id: 'r-1', userId: users()[0].id, organizationId: 'own-org', workos_membership_id: 'm-1', workos_role: 'admin', status: 'inactive', updatedAt: new Date(0) }];
  assert.deepEqual([await signIn(known), cookies.some((cookie) => /^edwind_current_org=[^;]/.test(cookie))], [['/onboarding', true], false]);
  users()[0].info = { onboardingComplete: true };
  assert.deepEqual(await signIn(known), ['/?error=account_inactive', false], 'without one');
});

test('the organization at sign-in is the one of the own record, not of another with that address', async () => {
  const hasOrganization = () => cookies.some((cookie) => /^edwind_current_org=[^;]/.test(cookie));
  Object.assign(users()[0], { workos_user_id: known.id, email: known.email, sub_organizationId: 1001, info: { onboardingComplete: true } });
  assert.deepEqual([await signIn(known), hasOrganization()], [['/projects', true], true]);
  Object.assign(users()[0], { email: 'old@one.test', sub_organizationId: null });
  store.tables.organization_memberships = [];
  stored(known.email, { sub_organizationId: 1001 });
  users().unshift(users().pop());
  assert.deepEqual([await signIn(known), hasOrganization()], [['/projects', true], false]);
  assert.ok(cookies.some((cookie) => cookie.startsWith('edwind_current_org=; HttpOnly; Path=/; Max-Age=0')), 'and the choice of whoever used this browser before doesn\'t stay');
});

test('team invitations: one refused person is passed over; when the service fails the rest is not tried', async () => {
  const team = async (teamInvites) => {
    let settled = 0;
    await inviteTeam({ ...invitation({ workos: invitationService() }), teamInvites, onSettled: () => { settled += 1; } });
    return settled;
  };
  const six = ['a', 'B', 'c', 'd', 'e', 'f'].map((name) => ({ email: `${name}@two.test`, role: 'owner' }));
  for (const [first, expected] of [[undefined, [5, 5]], [{ status: 422, code: 'x', message: 'x' }, [5, 5]], [{ status: 502, message: 'x' }, [0, 1]], [{ status: 401, message: 'x' }, [0, 1]]]) {
    store = createSchemaDb(twoOrganizations());
    sent = [];
    answer = (method, path, body) => (method === 'POST' && body?.email === 'a@two.test' ? first : undefined);
    assert.deepEqual([await team(six), mails().length], expected, JSON.stringify(first));
    for (const [, , body] of mails()) assert.deepEqual([body.email, body.role_slug], [toAddress(body.email), 'member']);
  }
  assert.deepEqual([await team(undefined), await team([null, {}, { email: ' ' }])], [0, 0]);
  sent = [];
  answer = undefined;
  store.db.$transaction = async () => { throw new Error('refused'); };
  assert.deepEqual([await team(six), mails().length], [0, 0], 'the database');
});

test('people are created in one place only', () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const root = new URL('../../', import.meta.url).pathname;
  const makers = globSync('src/**/*.js', { cwd: root }).filter((path) => /\buser\.(create|createMany|upsert)\(/.test(read(path)));
  assert.deepEqual(makers, ['src/lib/users/newUsers.js']);
});
