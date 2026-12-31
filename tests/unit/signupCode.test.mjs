// Run with: node --test tests/unit/signupCode.test.mjs
// A sign-up with a code by email: nothing is made before the address is proven, nobody learns who has
// an account, and nothing changes for a person who has one. The sign-in service is imitated here with
// the rules it documents: the newest code counts, once, and three wrong tries end it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { inspect } from 'node:util';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Sign-ups are paused for now; here they can be opened and paused
register(`data:text/javascript,${encodeURIComponent(`export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  return url.endsWith('/signupPause.js') ? { ...loaded, source: String(loaded.source).replace('export const NEW_SIGNUPS_PAUSED = true;', 'export let NEW_SIGNUPS_PAUSED = false; globalThis.pauseSignups = (value) => { NEW_SIGNUPS_PAUSED = value; };') } : loaded;
};`)}`);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
process.env.WORKOS_COOKIE_PASSWORD = 'made-up-'.repeat(10);
process.env.PLATFORM_ADMIN_USER_IDS = 'user_platformAdmin1';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

let store;
let service; // the sign-in service: its accounts and memberships, what it was asked, and what it answers instead
const list = (data) => ({ object: 'list', data, list_metadata: {} });
const refusal = (http, code) => ({ http, code, message: `Their words about sam@two.test` });
const session = (id) => `x.${Buffer.from(JSON.stringify({ sid: id })).toString('base64url')}.x`;
const accountOf = (email) => service.accounts.find((one) => one.email.toLowerCase() === email.toLowerCase());
const newAccount = (values) => { const account = { object: 'user', id: `w-${service.accounts.length + 1}`, email_verified: false, password: null, ...values }; service.accounts.push(account); return account; };
const answers = {
  'POST /user_management/magic_auth': ({ email }) => {
    const account = accountOf(email) ?? newAccount({ email });
    account.code = { value: String(100000 + service.asked.length), misses: 0, used: false, expired: false };
    return { object: 'magic_auth', id: 'ma-1', user_id: account.id, email, code: account.code.value };
  },
  'POST /user_management/authenticate': ({ email, code }) => {
    const account = accountOf(email);
    if (!account?.code) return refusal(404, 'entity_not_found');
    if (account.code.used) return refusal(400, 'one_time_code_previously_used');
    if (account.code.expired) return refusal(400, 'one_time_code_expired');
    if (account.code.misses === 3) return refusal(400, 'one_time_code_too_many_attempts');
    if (account.code.value !== code) { account.code.misses += 1; return refusal(400, 'invalid_one_time_code'); }
    account.code.used = true;
    account.email_verified = true;
    return { user: account, access_token: session(`session-${account.id}`), refresh_token: 'r' };
  },
  'POST /user_management/sessions/revoke': () => ({}),
  'POST /organizations': ({ name }) => ({ object: 'organization', id: 'new-workos-org', name, domains: [] }),
  'POST /user_management/organization_memberships': (body) => { service.memberships.push({ object: 'organization_membership', id: 'm-9', ...body, status: 'active', role: { slug: 'admin' } }); return service.memberships.at(-1); },
  'GET /user_management/organization_memberships': () => list(service.memberships),
  'POST /user_management/invitations': ({ email }) => ({ object: 'invitation', id: 'i-1', email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' }),
};
globalThis.fetch = async (request, options = {}) => {
  if (!(options.signal instanceof AbortSignal)) service.unlimited = true;
  const { pathname } = new URL(String(request?.url ?? request));
  const body = options.body ? JSON.parse(options.body) : undefined;
  const method = options.method ?? 'GET';
  const what = `${method} ${pathname}`;
  service.asked.push([what, body]);
  const id = pathname.match(/^\/user_management\/users\/(.+)$/)?.[1];
  const account = id && service.accounts.find((one) => one.id === id);
  let given = service.instead?.(what, body) ?? answers[what]?.(body);
  if (!given && id) given = account ? (method === 'PUT' ? Object.assign(account, body) : account) : refusal(404, 'entity_not_found');
  const { http = 200, ...answer } = given ?? list([]);
  if (http === 'down') throw new Error('Their words about sam@two.test');
  return Response.json(answer, { status: http });
};
useAsSharedClient(() => store);
const { createUser } = await import('../../src/lib/users/newUsers.js');
const { verifySessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { encrypt, hash } = await import('../../src/lib/crypto/index.js');
const { readSignupPass, signupPassCookie, SIGNUP_PASS_SECONDS } = await import('../../src/lib/signup/signupPass.js');

const LOGS = ['log', 'info', 'warn', 'error'];
let clock = Date.now(); // each test starts hours after the last one, when nobody is over a limit any more
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: clock += 3 * 60 * 60 * 1000 });
  store = createSchemaDb(twoOrganizations());
  service = { accounts: [], memberships: [], asked: [] };
  globalThis.pauseSignups?.(false);
  for (const name of LOGS) t.mock.method(console, name, () => {});
});

/** A browser: keeps its cookies, and is signed in as `userId` or not at all */
function browser(userId) {
  const jar = new Map(userId ? [['workos_user_id', userId]] : []);
  const post = async (path, body) => {
    const { default: route } = await import(`../../src/pages/api/${path}.js`);
    const res = makeRes();
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    await route.POST({ method: 'POST', url: '/', query: {}, body, headers: { cookie, 'x-vercel-forwarded-for': '192.0.2.1' }, cookies: {}, auth: userId ? { userId } : null }, res).catch((error) => {
      if (typeof error?.statusCode !== 'number') throw error;
      res.status(error.statusCode).json(error.toJSON());
    });
    for (const line of [res.headers['Set-Cookie'] ?? []].flat()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      if (/Max-Age=0/i.test(line)) jar.delete(name); else jar.set(name, value);
    }
    return { status: res.statusCode, body: res.body, headers: res.headers };
  };
  return { jar, post, code: (email = SAM) => post('signup/code', { email }), confirm: (code, email = SAM) => post('signup/confirm', { email, code }), complete: (values) => post('signup/complete', { ...SIGN_UP, ...values }) };
}
const SAM = 'sam@two.test';
const SIGN_UP = { firstName: 'Sam', lastName: 'S', email: SAM, password: 'A-made-up-1-password', organizationName: 'New', selectedPlan: 'essential', teamInvites: [{ email: 'pat@two.test', role: 'member' }] };
const codeFor = (email = SAM) => accountOf(email).code.value;
const users = () => store.tables.user;
const ended = () => asked('POST /user_management/sessions/revoke').map(([, { session_id: id }]) => id);
const named = (email) => users().find((row) => row.email === email);
const asked = (what) => service.asked.filter(([one]) => one.startsWith(what));
/** All that is in the database, without the counts for the limits (signupLimits.test.mjs) */
const everything = () => { const { usage_logs: counts = [], ...rest } = structuredClone(store.tables); return { ...rest, usage_logs: counts.filter(({ provider }) => provider !== 'signup-limit') }; };
const person = (values) => createUser(store.db, { email: SAM, firstName: 'Sam', lastName: 'S', password: 'x', info: {}, ...values });
/** As after an hour: the limits start again */
const anHourLater = () => { store.tables.usage_logs = []; };
/** As the shared client does: a deleted record is found only when asked for */
function hideDeleted() {
  const { findUnique, findMany } = store.db.user;
  store.db.user.findUnique = async (args) => { const row = await findUnique(args); return row && users().find(({ id }) => id === row.id).deletedAt ? null : row; };
  store.db.user.findMany = (args) => findMany({ ...args, where: { deletedAt: null, ...args.where } });
}
/** A browser that has proven its address */
async function proven(email = SAM) {
  const one = browser();
  assert.equal((await one.code(email)).status, 200);
  assert.deepEqual((await one.confirm(codeFor(email), email)).body, { confirmed: true });
  return one;
}

test('nothing is made before the address is proven; then the record, the organization and the invitations', async () => {
  const before = everything();
  const one = browser();
  assert.deepEqual([(await one.complete()).status, (await one.code()).body], [403, { sent: true }]);
  assert.equal((await one.complete()).status, 403, 'a code that was only sent proves nothing');
  assert.deepEqual((await one.confirm(codeFor())).body, { confirmed: true });
  assert.deepEqual(everything(), before);
  assert.deepEqual(service.asked.map(([what]) => what), ['POST /user_management/magic_auth', 'POST /user_management/authenticate']);
  assert.equal(accountOf(SAM).password, null);

  users()[0].username = 'sam';
  const { status, body } = await one.complete({ teamInvites: [...SIGN_UP.teamInvites, { email: 'foreign-user@example.test' }] });
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(named(SAM).username, /^sam-/, 'somebody else is called that already');
  const { id, workos_user_id: account, sub_organizationId: part } = named(SAM);
  assert.equal(store.tables.organization_memberships.find((row) => row.userId === id).status, 'active');
  assert.deepEqual([account, store.tables.sub_organizations.find((row) => row.id === part).organizationId], [accountOf(SAM).id, body.organization.id]);
  assert.equal(store.tables.organizations.find((row) => row.createdBy === id).title, 'New');
  assert.deepEqual([accountOf(SAM).password, accountOf(SAM).first_name], [SIGN_UP.password, 'Sam']);
  assert.deepEqual(asked('POST /user_management/invitations').map(([, { email }]) => email), ['pat@two.test'], 'not to somebody with an account');
  assert.deepEqual([one.jar.has('edbahn_session'), one.jar.has('edbahn_signup')], [true, false], 'signed in, and the pass is gone');
  assert.ok(!service.asked.some(([, sent]) => sent && 'email_verified' in sent), 'only the service itself says that an address is verified');
  assert.equal(service.unlimited, undefined, 'each question to the service has a time limit');
});

test('the last step takes only a pass for this address, that is not too old and says the code was right', async () => {
  await proven();
  const inJar = (cookie) => { const one = browser(); if (cookie) one.jar.set(...cookie.split(';')[0].split(/=(.*)/s)); return one; };
  const userId = accountOf(SAM).id;
  const old = Date.now() - SIGNUP_PASS_SECONDS * 1000;
  for (const [what, cookie] of [
    ['none', undefined],
    ['another address', signupPassCookie({ email: 'other@two.test', userId })],
    ['too old', signupPassCookie({ email: SAM, userId }, old)],
    ['made up', 'edbahn_signup=made-up'],
    ['another cookie of ours', `edbahn_signup=${encodeURIComponent(encrypt({ organizationId: 'own-org', userId }))}`],
    ['made for another use', `edbahn_signup=${encodeURIComponent(encrypt({ address: hash(SAM), userId, until: Date.now() + 60_000 }))}`],
  ]) {
    const { status, body } = await inJar(cookie).complete();
    assert.deepEqual([status, body.code], [403, 'EMAIL_NOT_CONFIRMED'], what);
  }
  assert.equal((await inJar(signupPassCookie({ email: SAM, userId }, old + 60000)).complete({ email: ' Sam@Two.test ' })).status, 200, 'the same address in capitals');
});

test('the last step asks the service again: an address that is no longer theirs, or not verified, is refused', async () => {
  const one = await proven();
  const [account, pass] = [accountOf(SAM), one.jar.get('edbahn_signup')];
  const refused = async (why) => {
    one.jar.set('edbahn_signup', pass); // each time with a pass that is good
    const count = asked('GET /user_management/users/').length;
    assert.equal((await one.complete()).status, 403, why);
    assert.equal(asked('GET /user_management/users/').length, count + 1, `the service was asked: ${why}`);
  };
  for (const change of [{ email_verified: false }, { email: 'new@two.test' }]) {
    const was = { ...account };
    Object.assign(account, change);
    await refused(JSON.stringify(change));
    Object.assign(account, was);
  }
  service.instead = (what) => (what.startsWith('GET /user_management/users/') ? refusal(404, 'entity_not_found') : undefined);
  await refused('the account is gone');
  assert.deepEqual([asked('PUT').length, named(SAM)], [0, undefined]);
});

test('a code: wrong, locked after three tries, too old, used, or replaced by a newer one', async () => {
  const one = browser();
  await one.code();
  const first = codeFor();
  await one.code();
  const texts = [];
  for (const code of [first, '000000', '000001', codeFor()]) texts.push((await one.confirm(code)).body);
  assert.deepEqual(texts.map(({ reason }) => reason), ['wrong', 'wrong', 'wrong', 'locked']);
  await one.code();
  accountOf(SAM).code.expired = true;
  assert.equal((await one.confirm(codeFor())).body.reason, 'old');
  await one.code();
  assert.equal((await one.confirm(` ${codeFor().slice(0, 3)} ${codeFor().slice(3)}\n`)).status, 200, 'pasted with spaces');
  assert.equal((await one.confirm(codeFor())).body.reason, 'old', 'a second time');
  const count = service.asked.length;
  for (const code of ['', '12345', '1234567', 'abcdef', undefined, null, 123456, ['123456'], { length: 6 }]) assert.deepEqual([(await one.confirm(code)).status, (await one.confirm(code)).body.reason], [400, 'wrong'], String(code));
  assert.equal(service.asked.length, count, 'what is no code is not handed in');
});

test('the service is busy or does not answer: plain words, and nothing is made', async () => {
  const one = browser();
  for (const [given, sending, checking] of [
    [refusal(429, 'rate_limit_exceeded'), 429, 429], [refusal('down'), 503, 503], [refusal(500, 'x'), 503, 503], [refusal(403, 'x'), 503, 503], [refusal(422, 'invalid_request_parameters'), 400, 503],
  ]) {
    service.instead = () => given;
    const { status, body, headers } = await one.code('new@two.test');
    assert.deepEqual([status, headers['Retry-After'], one.jar.size], [sending, status === 429 ? '60' : undefined, 0]);
    assert.doesNotMatch(body.error, /@|_/);
    service.instead = undefined;
    await one.code();
    service.instead = () => given;
    const checked = await one.confirm('123456');
    assert.deepEqual([checked.status, checked.headers['Retry-After']], [checking, checked.status === 429 ? '60' : undefined]);
    one.jar.clear();
    anHourLater();
  }
  service.instead = (what, body) => (what.endsWith('/authenticate') ? { user: { object: 'user', id: 'w-1', email: body.email, email_verified: false }, access_token: session('s'), refresh_token: 'r' } : undefined);
  await one.code();
  assert.equal((await one.confirm('123456')).status, 503, 'accepted, but the service does not say that it is verified');
  assert.equal(asked('POST /user_management/sessions/revoke').length, 1);
});

test('sending a code says the same to everybody, and never looks here', async () => {
  await person({ email: 'member@two.test', workos_user_id: 'w-member' });
  await person({ email: 'invited@two.test', password: 'pending_invitation' });
  await person({ email: 'gone@two.test', deletedAt: new Date() });
  const refuse = async () => { throw new Error('no look-up'); };
  for (const call of ['findUnique', 'findFirst', 'findMany', 'count']) store.db.user[call] = refuse;
  const said = [];
  for (const name of ['member', 'invited', 'gone', 'nobody']) {
    const { status, body, headers } = await browser().code(`${name}@two.test`);
    said.push(JSON.stringify([status, body, Object.keys(headers), headers['Set-Cookie'].map((line) => line.replace(/=[^;]+/, '').length)]));
  }
  assert.equal(new Set(said).size, 1, said.join('\n'));
  for (const email of [undefined, '', 'sam', 'sam@two', 'a b@two.test', ['sam@two.test'], `${'a'.repeat(250)}@two.test`]) assert.equal((await browser().post('signup/code', { email })).status, 400, String(email));
});

test('without a code sent to this browser nothing is checked: an earlier code would tell who has an account', async () => {
  newAccount({ email: 'member@two.test', code: { value: '111111', misses: 0, used: true } });
  for (const email of ['member@two.test', 'nobody@two.test', undefined]) assert.equal((await browser().confirm('111111', email)).body.reason, 'old');
  const one = browser();
  await one.code();
  assert.equal((await one.confirm(codeFor(), 'member@two.test')).body.reason, 'old', 'a code for another address');
  assert.equal(asked('POST /user_management/authenticate').length, 0);
});

test('the right code for somebody who has a record, or was invited or deleted: nothing changes', async () => {
  await person({ email: 'member@two.test', workos_user_id: 'w-1', sub_organizationId: 1001 });
  await person({ email: 'invited@two.test', password: 'pending_invitation', isActive: false });
  await person({ email: 'gone@two.test' });
  Object.assign(named('gone@two.test'), { deletedAt: new Date() });
  await person({ email: 'capitals@two.test' });
  named('capitals@two.test').email = 'Capitals@Two.test';
  hideDeleted();
  const before = everything();
  for (const name of ['member', 'invited', 'gone', 'capitals']) {
    const email = `${name}@two.test`;
    const account = newAccount({ email, password: 'their own' });
    const one = browser();
    await one.code(email);
    const { status, body } = await one.confirm(codeFor(email), email);
    assert.deepEqual([status, body.reason], [409, 'account'], name);
    assert.equal(one.jar.size, 0, 'no pass');
    assert.deepEqual(asked('POST /user_management/sessions/revoke').at(-1)[1], { session_id: `session-${account.id}` });
    assert.equal((await one.complete({ email })).status, 403);
    assert.equal(account.password, 'their own');
  }
  assert.deepEqual([everything(), asked('PUT').length], [before, 0]);
  for (const code of ['organization_selection_required', 'mfa_challenge', 'mfa_enrollment', 'sso_required']) {
    const one = browser();
    await one.code('other@two.test');
    service.instead = () => refusal(403, code);
    assert.equal((await one.confirm('123456', 'other@two.test')).body.reason, 'account', code);
    service.instead = undefined;
  }
});

test('a record that is made between the code and the last step: their password stays', async () => {
  const one = await proven();
  await person({ password: 'pending_invitation' });
  const before = everything();
  assert.equal((await one.complete()).status, 409);
  assert.deepEqual([everything(), asked('PUT').length, accountOf(SAM).password], [before, 0, null]);
});

/** Who can't sign up, though no record has exactly this address */
const HAVE_A_RECORD = {
  'the record of the account has another address': { email: 'other@two.test', workos_user_id: 'w-1' },
  'the record has the number of the account': { id: 'w-1', email: 'other@two.test' },
  'the record of the account was deleted': { email: 'other@two.test', workos_user_id: 'w-1', deletedAt: new Date() },
  'a deleted record had the address': { workos_user_id: 'w-older', deletedAt: new Date() },
  'the address in other capitals, twice': [{ email: 'a@two.test' }, { email: 'b@two.test' }],
};
for (const [what, given] of Object.entries(HAVE_A_RECORD)) {
  test(`${what}: refused after the code, and at the last step before anything changes`, async () => {
    const records = async () => {
      for (const { deletedAt = null, ...values } of [given].flat()) await person(values).then((row) => Object.assign(users().find(({ id }) => id === row.id), { deletedAt }));
      if (Array.isArray(given)) [named('a@two.test').email, named('b@two.test').email] = ['Sam@two.test', 'SAM@two.test'];
      hideDeleted();
    };
    const late = await proven();
    await records();
    const before = everything();
    assert.equal((await late.complete()).status, 409);
    assert.deepEqual([asked('PUT').length, asked('POST /organizations').length, accountOf(SAM).password, late.jar.size], [0, 0, null, 0]);
    assert.deepEqual(ended(), ['session-w-1']);
    const early = browser();
    await early.code();
    assert.equal((await early.confirm(codeFor())).body.reason, 'account');
    assert.deepEqual([early.jar.size, ended().length, everything()], [0, 2, before]);
  });
}

test('a session nobody will use is ended: a refused last step, and a sign-up that is started again', async () => {
  const held = async (change) => { const one = await proven(); change?.(); return one; };
  const refused = await held(() => { accountOf(SAM).email_verified = false; });
  assert.deepEqual([(await refused.complete()).status, ended().length, refused.jar.size], [403, 1, 0]);
  const other = await held();
  assert.deepEqual([(await other.complete({ email: 'other@two.test' })).status, ended().length, other.jar.size], [403, 2, 0], 'with another address');
  const again = await held();
  await again.code('other@two.test');
  assert.equal(ended().length, 3, 'a new code, for whichever address');
  assert.equal((await again.confirm(codeFor('other@two.test'), 'other@two.test')).status, 200);
  assert.equal(ended().length, 3);

  anHourLater();
  // A code that can't be sent ends nothing: the sign-up can still be finished
  const kept = await held();
  service.instead = (what) => (what.endsWith('/magic_auth') ? refusal(429, 'x') : undefined);
  assert.equal((await kept.code()).status, 429);
  service.instead = undefined;
  assert.equal(ended().length, 3);
  // Confirmed a second time, with a code another browser had sent
  await browser().code();
  assert.equal((await kept.confirm(codeFor())).status, 200);
  assert.equal(ended().length, 4);
  // The service doesn't answer: the person is told the same
  service.instead = (what) => (what.endsWith('/revoke') ? refusal('down') : undefined);
  assert.equal((await kept.code()).status, 200);
  service.instead = undefined;
  assert.equal((await kept.confirm(codeFor())).status, 200);
  const count = ended().length;
  assert.equal((await kept.complete()).status, 200);
  assert.equal(ended().length, count, 'the session of a finished sign-up stays');
});

test('a database error in any step: a plain answer, and only its code in the log', async () => {
  const fail = async () => { throw Object.assign(new Error('refused Sam S sam@two.test'), { code: 'P2010', meta: { email: SAM } }); };
  const logs = () => LOGS.flatMap((name) => console[name].mock.calls.map((call) => inspect(call.arguments))).join('\n');
  for (const [table, call, path] of [
    ['user', 'findMany', 'confirm'], ['user', 'findMany', 'complete'], ['organizations', 'create', 'complete'], ['sub_organizations', 'create', 'complete'], ['user', 'update', 'complete'],
  ]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], asked: [] };
    const one = browser();
    await one.code();
    if (path === 'complete') await one.confirm(codeFor());
    store.db[table][call] = fail;
    const { status, body } = path === 'complete' ? await one.complete() : await one.confirm(codeFor());
    assert.deepEqual([status, body], [500, { error: 'Something went wrong. Please try again in a moment.' }], `${table}.${call}`);
  }
  assert.match(logs(), /P2010/);
  assert.doesNotMatch(logs(), /sam|two\.test|refused/i);
});

test('a sign-up somebody left halfway can be started again, and an older password stops working', async () => {
  const stranger = browser();
  await stranger.code();
  await stranger.confirm('000000');
  accountOf(SAM).password = 'chosen by a stranger';
  const owner = await proven();
  assert.equal((await stranger.complete()).status, 403);
  assert.equal((await owner.complete()).status, 200);
  assert.equal(accountOf(SAM).password, SIGN_UP.password);
  assert.equal(service.accounts.length, 1);
});

test('when the last step fails it can be tried again without a new code, and nothing is taken away', async () => {
  const one = await proven();
  const failing = { 'PUT /user_management/users/w-1': [[refusal(400, 'password_strength_error'), 400], [refusal(422, 'x'), 400], [refusal('down'), 503], [refusal(500, 'x'), 503]], 'GET /user_management/users/w-1': [[refusal('down'), 503]] };
  for (const [where, cases] of Object.entries(failing)) {
    for (const [given, expected] of cases) {
      service.instead = (what) => (what === where ? given : undefined);
      const { status, body } = await one.complete();
      assert.equal(status, expected, `${where} ${given.http}`);
      assert.match(body.error, expected === 400 ? /^This password/ : /^We can't finish your sign-up/);
    }
  }
  service.instead = undefined;
  assert.equal(named(SAM), undefined);
  const { create } = store.db.user;
  store.db.user.create = async () => { throw Object.assign(new Error('refused sam@two.test'), { code: 'P1001' }); };
  assert.equal((await one.complete()).status, 500);
  assert.deepEqual([asked('DELETE').length, asked('POST /organizations').length], [0, 0]);
  store.db.user.create = create;
  assert.equal((await one.complete()).status, 200);
});

test('no code, address, password or text of the service in a log, an answer or a cookie', async () => {
  const seen = [];
  const one = browser();
  const keep = async (request) => { const { body, headers } = await request; seen.push(JSON.stringify([body, headers])); };
  for (const instead of [undefined, () => refusal(429, 'x'), () => refusal('down'), () => refusal(422, 'x')]) {
    service.instead = undefined;
    await one.code();
    service.instead = instead;
    await keep(one.code());
    await keep(one.confirm('000000'));
  }
  service.instead = undefined;
  await keep(one.code());
  const code = codeFor();
  await keep(one.confirm(code));
  service.instead = (what) => (/^(PUT|POST \/organizations|POST .*memberships)/.test(what) ? refusal(400, 'x') : undefined);
  await keep(one.complete());
  service.instead = (what) => (/^(POST \/organizations|POST .*memberships)/.test(what) ? refusal(400, 'x') : undefined);
  await keep(one.complete());
  seen.push(...LOGS.flatMap((name) => console[name].mock.calls.map((call) => call.arguments.map((part) => (part instanceof Error ? part.stack : String(part))).join(' '))));
  const all = seen.join('\n');
  assert.ok(seen.length > 12);
  for (const secret of [code, SAM, 'sam%40', SIGN_UP.password, 'Their words']) assert.ok(!all.includes(secret), `${secret} in: ${seen.find((text) => text.includes(secret))}`);
  for (const file of ['pages/api/onboarding/complete.js', 'pages/api/signup/complete.js', 'lib/onboarding/onboardingFlow.js', 'lib/signup/emailCode.js']) {
    const logs = readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8').match(/console\.\w+\(.*/g);
    assert.deepEqual(logs.filter((log) => /['`], /.test(log) && !/, reasonOf\(\w+\)\)/.test(log)), [], `${file}: a status or a code`);
  }
  // Nor in a readable form inside the pass
  const [line] = [signupPassCookie({ email: SAM, userId: 'w-1', sessionId: 's' })];
  const pass = readSignupPass({ headers: { cookie: line.split(';')[0] } }, SAM);
  assert.deepEqual(Object.keys(pass).sort(), ['address', 'sessionId', 'until', 'use', 'userId']);
  assert.doesNotMatch(JSON.stringify(pass), /sam|two/i);
  for (const part of ['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${SIGNUP_PASS_SECONDS}`]) assert.ok(line.includes(part), part);
});

const ADMIN = 'user_platformAdmin1';
test('while sign-ups are paused only a platform admin can try one, and nothing of their own changes', async () => {
  await import('../../src/lib/signup/signupPause.js');
  globalThis.pauseSignups(true);
  const waits = async (userId) => {
    const one = browser(userId);
    for (const path of ['signup/code', 'signup/confirm', 'signup/complete', 'onboarding/confirm-email']) {
      const { status, body, headers } = await one.post(path, { ...SIGN_UP, code: '123456' });
      assert.deepEqual([status, body.paused, headers['Retry-After']], [503, true, '3600'], `${path} for ${userId}`);
    }
  };
  await person({ email: 'member@one.test', workos_user_id: 'user_member', isActive: true });
  for (const userId of [undefined, 'user_somebodyElse', 'user_member', ADMIN]) await waits(userId);
  await person({ email: 'admin@one.test', workos_user_id: ADMIN, isActive: false });
  await waits(ADMIN);
  assert.equal(service.asked.length, 0);

  named('admin@one.test').isActive = true;
  const own = structuredClone(named('admin@one.test'));
  const one = browser(ADMIN);
  assert.equal((await one.code()).status, 200);
  assert.equal((await one.confirm(codeFor())).status, 200);
  assert.equal((await one.complete()).status, 200);
  assert.deepEqual(named('admin@one.test'), own);
  assert.equal(verifySessionToken(decodeURIComponent(one.jar.get('edbahn_session')))?.userId, accountOf(SAM).id, 'the browser moves to the new person');
  assert.equal((await one.post('onboarding/confirm-email', { email: SAM, code: '123456' })).status, 503);
});

test('somebody signed in with an address that was never verified makes no organization before the code', async () => {
  await person({ workos_user_id: 'w-1' });
  newAccount({ email: SAM });
  const before = everything();
  const one = browser('w-1');
  const complete = () => one.post('onboarding/complete', { organizationName: 'New', selectedPlan: 'essential' });
  const { status, body } = await complete();
  assert.deepEqual([status, body.code], [403, 'EMAIL_NOT_CONFIRMED']);
  service.instead = (what) => (what.startsWith('GET /user_management/users/') ? refusal('down') : undefined);
  assert.equal((await complete()).status, 503, 'not asked is not verified');
  service.instead = undefined;
  await one.code();
  const confirm = (code, email = SAM) => one.post('onboarding/confirm-email', { email, code });
  assert.equal((await confirm('000000')).body.reason, 'wrong');
  assert.deepEqual(everything(), before);

  await one.code('other@two.test');
  assert.equal((await confirm(codeFor('other@two.test'), 'other@two.test')).status, 409, 'the code of another account');
  assert.equal((await complete()).status, 403);
  await one.code();
  assert.deepEqual((await confirm(codeFor())).body, { confirmed: true });
  assert.deepEqual([one.jar.has('edbahn_signup'), asked('POST /user_management/sessions/revoke').length], [false, 2]);
  assert.equal((await complete()).status, 200);
  assert.equal(store.tables.organizations.filter((row) => row.title === 'New').length, 1);
});
