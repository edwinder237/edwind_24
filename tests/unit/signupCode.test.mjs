// Run with: node --test tests/unit/signupCode.test.mjs
// A sign-up with a code by email: nothing is made before the address is proven, nobody learns who has
// an account, and nothing changes for a person who has one. The sign-in service and the mail service
// are imitated here; the tests read the code in the email, as a person does.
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
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up';
process.env.WORKOS_COOKIE_PASSWORD = 'made-up-'.repeat(10);
process.env.PLATFORM_ADMIN_USER_IDS = 'user_platformAdmin1';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

let store;
let service; // the sign-in service: its accounts and memberships, what it was asked, and what it answers instead
const list = (data) => ({ object: 'list', data, list_metadata: {} });
const refusal = (http, code) => ({ http, code, statusCode: http, name: code, message: `Their words about sam@two.test` });
const accountOf = (email) => service.accounts.find((one) => one.email.toLowerCase() === email.toLowerCase());
const newAccount = (values) => { const account = { object: 'user', id: `w-${service.accounts.length + 1}`, email_verified: false, password: null, ...values }; service.accounts.push(account); return account; };
const answers = {
  'POST /emails': () => ({ id: 'mail-1' }),
  'GET /user_management/users': (_, query) => list([accountOf(query.get('email'))].filter(Boolean)),
  'POST /user_management/users': (body) => (accountOf(body.email) ? refusal(422, 'user_creation_error') : newAccount(body)),
  'POST /organizations': ({ name }) => ({ object: 'organization', id: 'new-workos-org', name, domains: [] }),
  'POST /user_management/organization_memberships': (body) => { service.memberships.push({ object: 'organization_membership', id: 'm-9', ...body, status: 'active', role: { slug: 'admin' } }); return service.memberships.at(-1); },
  'GET /user_management/organization_memberships': () => list(service.memberships),
  'POST /user_management/sessions/revoke': ({ session_id: id }) => { service.sessions.find((one) => one.id === id).status = 'ended'; return {}; },
  'POST /user_management/invitations': ({ email }) => ({ object: 'invitation', id: 'i-1', email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' }),
};
globalThis.fetch = async (request, options = {}) => {
  if (!(options.signal instanceof AbortSignal) && !String(request).includes('resend')) service.unlimited = true;
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  const body = options.body ? JSON.parse(options.body) : undefined;
  const method = options.method ?? 'GET';
  const what = `${method} ${pathname}`;
  service.asked.push([what, body]);
  const [, id, more] = pathname.match(/^\/user_management\/users\/([^/]+)(?:\/(sessions|auth_factors))?$/) ?? [];
  const account = id && service.accounts.find((one) => one.id === id);
  let given = service.instead?.(what, body) ?? answers[what]?.(body, searchParams);
  if (!given && more) given = list(structuredClone((more === 'sessions' ? service.sessions : service.factors).filter(({ user_id: whose }) => whose === id)));
  if (what.startsWith('DELETE /auth/factors/') && !given) { service.factors = service.factors.filter((one) => !pathname.endsWith(`/${one.id}`)); return new Response(null, { status: 204 }); }
  if (!given && id) given = account ? (method === 'PUT' ? Object.assign(account, body) : account) : refusal(404, 'entity_not_found');
  const { http = 200, ...answer } = given ?? list([]);
  if (http === 'down') throw new Error('Their words about sam@two.test');
  return Response.json(answer, { status: http });
};
useAsSharedClient(() => store);
const { createUser } = await import('../../src/lib/users/newUsers.js');
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { firstCheckout } = await import('../../src/lib/onboarding/onboardingAnswer.js');
let payment; // what the payment service answers
const stripe = getStripe();
stripe.customers.search = stripe.subscriptions.list = async () => ({ data: [] });
stripe.customers.create = async () => ({ id: 'customer-new' });
stripe.customers.retrieve = async (id) => ({ id, metadata: {} });
stripe.checkout.sessions.create = (config) => payment(config);
const { verifySessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { encrypt, hash } = await import('../../src/lib/crypto/index.js');
const { keyedFingerprint } = await import('../../src/lib/signup/keyedFingerprint.js');
const { CODE_SECONDS, codeSentCookie, makeCode, readSignupPass, signupPassCookie, SIGNUP_PASS_SECONDS } = await import('../../src/lib/signup/signupPass.js');

const LOGS = ['log', 'info', 'warn', 'error'];
let clock = Date.now(); // each test starts hours after the last one, when nobody is over a limit any more
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: clock += 3 * 60 * 60 * 1000 });
  store = createSchemaDb(twoOrganizations());
  service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
  payment = async ({ line_items: [{ price }] }) => ({ url: `https://pay.test/${price}` });
  globalThis.pauseSignups?.(false);
  for (const name of LOGS) t.mock.method(console, name, () => {});
});

/** A browser: keeps its cookies, and is signed in as `userId` or not at all */
function browser(userId) {
  const jar = new Map(userId ? [['workos_user_id', userId]] : []);
  const post = async (path, body, orgContext) => {
    const { default: route } = await import(`../../src/pages/api/${path}.js`);
    const res = makeRes();
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    await (async () => route.POST({ method: 'POST', url: '/', query: {}, body, headers: { cookie, 'x-vercel-forwarded-for': '192.0.2.1' }, cookies: {}, auth: userId ? { userId } : null, orgContext }, res))().catch((error) => {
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
const SIGN_UP = { firstName: 'Sam', lastName: 'S', email: SAM, password: 'A-made-up-1-password', organizationName: 'New', selectedPlan: 'essential' };
const mailsTo = (email = SAM) => asked('POST /emails').map(([, mail]) => mail).filter(({ to }) => to[0] === email);
const codeFor = (email = SAM) => mailsTo(email).at(-1).text.match(/^[0-9]{6}$/m)[0];
const wrongFor = (email = SAM) => (codeFor(email) === '000000' ? '000001' : '000000');
const users = () => store.tables.user;
const named = (email) => users().find((row) => row.email === email);
const asked = (what) => service.asked.filter(([one]) => one.startsWith(what));
/** All that is in the database, without what the limits count (signupLimits.test.mjs) */
const everything = () => { const { usage_logs: counts = [], ...rest } = structuredClone(store.tables); return { ...rest, usage_logs: counts.filter(({ provider, action }) => provider !== 'signup-limit' && action !== 'signup_code') }; };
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

test('nothing is made before the address is proven; then the record and the organization, and then the first team', async () => {
  const before = everything();
  const one = browser();
  assert.deepEqual([(await one.complete()).status, (await one.code()).body], [403, { sent: true }]);
  assert.equal((await one.complete()).status, 403, 'a code that was only sent proves nothing');
  assert.equal((await one.confirm(wrongFor())).body.reason, 'wrong');
  assert.equal(service.accounts.length, 0, 'nor does a wrong one');
  assert.deepEqual((await one.confirm(codeFor())).body, { confirmed: true });
  assert.deepEqual(everything(), before);
  assert.deepEqual(service.asked.map(([what]) => what), ['POST /emails', 'GET /user_management/users', 'POST /user_management/users']);
  assert.deepEqual([accountOf(SAM).password, accountOf(SAM).email_verified], [null, true], 'an account nobody can sign in to yet');

  users()[0].username = 'sam';
  const { status, body } = await one.complete();
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(named(SAM).username, /^sam-/, 'somebody else is called that already');
  const { id, workos_user_id: account, sub_organizationId: part } = named(SAM);
  assert.equal(store.tables.organization_memberships.find((row) => row.userId === id).status, 'active');
  assert.deepEqual([account, store.tables.sub_organizations.find((row) => row.id === part).organizationId], [accountOf(SAM).id, body.organization.id]);
  assert.equal(store.tables.organizations.find((row) => row.createdBy === id).title, 'New');
  assert.deepEqual([accountOf(SAM).password, accountOf(SAM).first_name], [SIGN_UP.password, 'Sam']);
  assert.equal(body.checkoutUrl, 'https://pay.test/price-essential');
  assert.equal(asked('POST /user_management/invitations').length, 0);
  const team = { teamInvites: [{ email: 'pat@two.test', role: 'member' }, { email: 'foreign-user@example.test' }] };
  const own = { organizationId: body.organization.id, workosOrgId: body.organization.workos_org_id, userId: account };
  const begun = performance.now();
  assert.deepEqual((await one.post('onboarding/invitations', team, own)).body, { left: 0 }, 'no word about who has an account');
  assert.ok(performance.now() - begun > 1990, 'nor in the time: a second for each');
  assert.deepEqual((await one.post('onboarding/invitations', team, own)).body, { left: 0 }, 'again');
  assert.deepEqual(asked('POST /user_management/invitations').map(([, sent]) => [sent.email, sent.organization_id, sent.inviter_user_id]), [['pat@two.test', 'new-workos-org', account]], 'once, and not to somebody with an account');
  assert.equal((await import('../../src/pages/api/onboarding/invitations.js')).default.scope, 'admin');
  assert.deepEqual([one.jar.has('edbahn_session'), one.jar.has('edbahn_signup')], [true, false], 'signed in, and the pass is gone');
  assert.equal(service.unlimited, undefined, 'each question to the service has a time limit');
});

test('who signed up is signed in here, and signs out here: there is no session at the sign-in service', async () => {
  const one = await proven();
  await one.complete();
  const { userId, sessionId, permissions } = verifySessionToken(decodeURIComponent(one.jar.get('edbahn_session')));
  assert.deepEqual([userId, sessionId, permissions], [accountOf(SAM).id, null, []]);
  assert.equal(asked('POST /user_management/authenticate').length, 0);
  const { default: route } = await import('../../src/pages/api/auth/logout.js');
  const res = Object.assign(makeRes(), { redirect(status, to) { this.gone = [status, to]; return this; } });
  await route.GET({ method: 'GET', url: '/', query: {}, headers: {}, cookies: {} }, res);
  assert.deepEqual(res.gone, [302, '/auth/post-logout']);
  assert.match([res.headers['Set-Cookie']].flat()[0], /^edbahn_session=.*Max-Age=0/i);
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

test('a code: wrong, too old, or replaced by a newer one; and what is no code is not even counted', async (t) => {
  const one = browser();
  await one.code();
  const first = codeFor();
  do { anHourLater(); await one.code(); } while (codeFor() === first);
  assert.equal((await one.confirm(first)).body.reason, 'wrong', 'the older code');
  assert.equal((await one.confirm(wrongFor())).body.reason, 'wrong');
  const count = service.asked.length;
  store.db.$transaction = async () => { throw new Error('counted'); };
  for (const code of ['', '12345', '1234567', 'abcdef', undefined, null]) {
    const { status, body } = await one.confirm(code);
    assert.deepEqual([status, body.reason], [400, 'wrong'], String(code));
  }
  for (const code of [123456, ['123456'], { length: 6 }]) {
    const { status, body } = await one.confirm(code);
    assert.deepEqual([status, body.error], [400, 'The code can\'t be read'], String(code));
  }
  delete store.db.$transaction;
  store = { ...store, db: createSchemaDb(twoOrganizations()).db };
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + CODE_SECONDS * 1000);
  assert.equal((await one.confirm(codeFor())).body.reason, 'old', 'after ten minutes');
  Date.now.mock.restore();
  assert.equal(service.asked.length, count, 'the sign-in service is asked nothing before the code is right');
  assert.equal((await one.confirm(` ${codeFor().slice(0, 3)} ${codeFor().slice(3)}\n`)).status, 200, 'pasted with spaces');
  assert.equal((await one.confirm(codeFor())).body.reason, 'old', 'a second time');
});

test('a code is good only for its own address, time and cookie', async () => {
  const jar = (cookie) => { const one = browser(); one.jar.set(...cookie.split(';')[0].split(/=(.*)/s)); return one; };
  const [now, code] = [Date.now(), '012345'];
  const good = codeSentCookie({ email: SAM, code, emailId: 5 }, now);
  const pass = readSignupPass({ headers: { cookie: good.split(';')[0] } }, SAM);
  const forged = (change) => `edbahn_signup=${encodeURIComponent(encrypt({ ...pass, ...change }))}`;
  const other = readSignupPass({ headers: { cookie: codeSentCookie({ email: 'other@two.test', code, emailId: 5 }, now).split(';')[0] } }, 'other@two.test');
  for (const [what, cookie, reason] of [
    ['of another address', forged({ seal: other.seal }), 'wrong'],
    ['kept longer', forged({ until: pass.until + 1 }), 'wrong'],
    ['cut short', forged({ seal: pass.seal.slice(0, -1) }), 'wrong'],
    ['of the limits', forged({ seal: keyedFingerprint('limits', `${pass.address}|${pass.until}|${code}`) }), 'wrong'],
    ['a plain fingerprint, without the key', forged({ seal: hash(`${pass.address}|${pass.until}|${code}`) }), 'wrong'],
    ['none', forged({ seal: undefined }), 'old'],
    ['already used', signupPassCookie({ email: SAM, userId: 'w-1' }), 'old'],
  ]) assert.equal((await jar(cookie).confirm(code)).body.reason, reason, what);
  assert.equal((await jar(good).confirm(code)).status, 200);
});

test('codes: six digits, never predictable, and all of them possible', (t) => {
  t.mock.method(Math, 'random', () => 0.5); // not made with this one
  const codes = Array.from({ length: 5000 }, makeCode);
  assert.ok(codes.every((code) => /^[0-9]{6}$/.test(code)));
  assert.ok(new Set(codes).size > 4900);
  assert.ok(codes.some((code) => code.startsWith('0')) && codes.some((code) => code.startsWith('9')));
  // What no answer shows: where they come from, and that comparing takes as long for each wrong one
  const source = readFileSync(new URL('../../src/lib/signup/signupPass.js', import.meta.url), 'utf8');
  for (const part of [/import \{ randomInt, randomUUID, timingSafeEqual \} from 'node:crypto'/, /String\(randomInt\(/, /&& timingSafeEqual\(given, sent\)/]) assert.match(source, part);
});

test('the mail service is busy, says no or does not answer: plain words, no code in the browser, and nothing is made', async () => {
  const sent = () => store.tables.usage_logs.filter(({ provider, success }) => provider === 'resend' && success).length;
  for (const [given, status, counts] of [
    [refusal(422, 'x'), 400, 0], [refusal(403, 'x'), 503, 0], [refusal(500, 'x'), 503, 1], [refusal('down'), 503, 1],
  ]) {
    anHourLater();
    const one = browser();
    service.instead = (what) => (what === 'POST /emails' ? given : undefined);
    const answer = await one.code('new@two.test');
    service.instead = undefined;
    assert.deepEqual([answer.status, one.jar.size, sent()], [status, 0, counts], `${given.http}: only one that surely wasn't sent isn't counted`);
    assert.doesNotMatch(answer.body.error, /@|_/);
  }
  // Too many emails at once: a second try, then the same
  service.instead = (what) => (what === 'POST /emails' ? refusal(429, 'rate_limit_exceeded') : undefined);
  const before = asked('POST /emails').length;
  assert.equal((await browser().code()).status, 503);
  assert.equal(asked('POST /emails').length, before + 2);
  assert.equal(service.accounts.length, 0);
});

test('the sign-in service can not confirm the address: the same code works again a moment later', async () => {
  const one = browser();
  await one.code();
  const given = [refusal(429, 'x'), refusal('down'), refusal(500, 'x'), refusal(403, 'x')];
  for (const [where, answersGiven] of [['GET /user_management/users', given], ['POST /user_management/users', [...given, refusal(422, 'x')]]]) {
    for (const answer of answersGiven) {
      anHourLater();
      service.instead = (what) => (what === where ? answer : undefined);
      const { status, body } = await one.confirm(codeFor());
      assert.deepEqual([status, body.reason, one.jar.size], [503, 'unavailable', 1], `${where} ${answer.http}`);
    }
  }
  service.instead = (what, body) => (/^(POST|PUT) .*users/.test(what) ? { object: 'user', id: 'w-1', email: SAM, ...body, email_verified: false } : undefined);
  assert.equal((await one.confirm(codeFor())).status, 503, 'it says that the address is not verified, though it was told');
  assert.equal((await one.complete()).status, 403);
  service.instead = (what, body) => (what === 'POST /user_management/users' ? { ...newAccount(body), http: 422 } : undefined);
  assert.equal((await one.confirm(codeFor())).status, 200, 'another request was first');
  service.instead = undefined;
  assert.equal((await one.complete()).status, 200);
});

/** What somebody can have who made the account before: a password, an open session and a second factor */
const madeBefore = (values) => {
  const { id } = newAccount({ email: SAM, password: 'chosen by a stranger', ...values });
  service.sessions.push({ object: 'session', id: `s-${id}`, user_id: id, status: 'active' });
  service.factors.push({ object: 'authentication_factor', id: `f-${id}`, type: 'totp', user_id: id });
  return id;
};
const isOpen = (id) => [service.sessions.some((one) => one.user_id === id && one.status === 'active'), service.factors.some((one) => one.user_id === id)];

test('an account that is there already: verified by the code, and nothing from before works any more', async () => {
  const other = madeBefore({ email: 'other@two.test' });
  for (const [email, isVerified] of [[SAM, false], ['verified@two.test', true]]) {
    const count = service.accounts.length;
    const id = madeBefore({ email, email_verified: isVerified });
    const one = await proven(email);
    const { password } = accountOf(email);
    assert.deepEqual([accountOf(email).email_verified, service.accounts.length], [true, count + 1], email);
    assert.match(password, /^Aa1-[\w-]{43}$/, 'right away: the last step may never come');
    assert.deepEqual(isOpen(id), [false, false], email);
    if (email === SAM) assert.equal((await one.complete()).status, 200);
  }
  assert.equal(accountOf(SAM).password, SIGN_UP.password);
  assert.deepEqual([accountOf('other@two.test').password, isOpen(other)], ['chosen by a stranger', [true, true]], 'nobody else\'s');
});

test('whichever step fails, an account that was there isn\'t verified, and the same code works a moment later', async () => {
  for (const [what, fails] of [
    ['the password', (request, body) => request.startsWith('PUT') && body.password],
    ['the sessions', (request) => request.endsWith('/sessions')],
    ['the end of a session', (request) => request.endsWith('/sessions/revoke')],
    ['the second factors', (request) => request.endsWith('/auth_factors')],
    ['the end of a second factor', (request) => request.startsWith('DELETE /auth/factors/')],
    ['the address', (request, body) => request.startsWith('PUT') && body.email_verified],
  ]) {
    anHourLater();
    Object.assign(service, { accounts: [], sessions: [], factors: [] });
    const id = madeBefore();
    const one = browser();
    await one.code();
    service.instead = (request, body) => (fails(request, body) ? refusal(500, 'x') : undefined);
    const { status, body } = await one.confirm(codeFor());
    assert.deepEqual([status, body.reason, accountOf(SAM).email_verified], [503, 'unavailable', false], what);
    service.instead = undefined;
    assert.deepEqual((await one.confirm(codeFor())).body, { confirmed: true }, what);
    assert.deepEqual([accountOf(SAM).email_verified, isOpen(id)], [true, [false, false]], what);
  }
});

test('a stranger makes the account in the moment before we do: nothing of theirs stays either', async () => {
  const one = browser();
  await one.code();
  let id;
  service.instead = (what) => { if (what === 'POST /user_management/users' && !id) { id = madeBefore(); return refusal(422, 'user_creation_error'); } return undefined; };
  assert.equal((await one.confirm(codeFor())).status, 200);
  assert.deepEqual([accountOf(SAM).email_verified, accountOf(SAM).password === 'chosen by a stranger', isOpen(id)], [true, false, [false, false]]);
});

test('a new account has nothing yet: nothing more is asked about it', async () => {
  await proven();
  assert.deepEqual(service.asked.map(([what]) => what).filter((what) => /PUT|session|factor/.test(what)), []);
});

test('sending a code says the same to everybody; only the email tells who has an account', async () => {
  await person({ email: 'member@two.test', workos_user_id: 'w-member' });
  await person({ email: 'invited@two.test', password: 'pending_invitation' });
  await person({ email: 'gone@two.test' });
  named('gone@two.test').deletedAt = new Date();
  await person({ email: 'capitals@two.test' });
  named('capitals@two.test').email = 'Capitals@Two.test';
  hideDeleted();
  const said = [];
  for (const name of ['member', 'invited', 'gone', 'capitals', 'nobody']) {
    anHourLater();
    const email = `${name}@two.test`;
    const one = browser();
    const { findMany } = store.db.user;
    let looks = 0;
    store.db.user.findMany = (args) => {
      looks += 1;
      assert.ok(args.where.OR.flatMap(Object.values).every(Boolean), 'an empty field would ask for everybody');
      return findMany(args);
    };
    const { status, body, headers } = await one.code(email);
    store.db.user.findMany = findMany;
    const tried = await one.confirm('123456', email);
    said.push(JSON.stringify([status, body, looks, Object.keys(headers), headers['Set-Cookie'].map((line) => [line.length, line.replace(/=[^;]+/, '')]), tried.status, tried.body]));
    const [mail] = mailsTo(email);
    assert.equal(/^[0-9]{6}$/m.test(mail.text), name === 'nobody', email);
    assert.equal(/already have an EDBAHN account/.test(mail.subject), name !== 'nobody', email);
  }
  assert.equal(new Set(said).size, 1, said.join('\n'));
  assert.equal(service.accounts.length, 0);
});

test('a field of another kind: the same answer to everybody, without what was sent; no email, no try, nobody asked', async () => {
  await person({ workos_user_id: 'w-1' });
  newAccount({ email: SAM, password: 'their own' });
  const one = browser('w-1');
  await one.code();
  const before = [structuredClone(store.tables), service.asked.length]; // with what the limits count
  const WRONG = [5, true, ['made-up'], { a: 'made-up' }, 'made-up\0', 'made-up'.repeat(2000)];
  for (const [path, fields] of [['signup/code', ['email']], ['signup/confirm', ['email', 'code']], ['onboarding/confirm-email', ['email', 'code']], ['signin/confirm', ['code']]]) {
    for (const field of fields) {
      for (const value of WRONG) {
        const said = [];
        for (const [who, email] of [[one, SAM], [browser(), SAM], [browser(), 'nobody@two.test']]) {
          const { status, body, headers } = await who.post(path, { ...(path !== 'signin/confirm' && { email }), ...(path !== 'signup/code' && { code: codeFor() }), [field]: value });
          assert.deepEqual([status, Object.keys(body.details?.fields ?? {})], [400, [field]], `${path} ${field} ${inspect(value).slice(0, 30)}`);
          said.push(JSON.stringify([body, headers]));
        }
        assert.equal(new Set(said).size, 1, said.join('\n'));
        assert.ok(!said[0].includes('made-up'));
      }
    }
  }
  assert.deepEqual([store.tables, service.asked.length], before);
  assert.ok(!JSON.stringify(LOGS.flatMap((name) => console[name].mock.calls.map((call) => call.arguments))).includes('made-up'));
  assert.equal((await one.post('onboarding/confirm-email', { email: SAM, code: codeFor() })).status, 200, 'and the code still works');
});

test('only what a browser takes for an address: nobody chooses a name in our email, or a second address', async () => {
  for (const email of [
    undefined, '', 'sam', 'sam@two', 'a b@two.test', ['sam@two.test'], `${'a'.repeat(250)}@two.test`, 'Win<sam@two.test', 'Win<sam@two.test>', '"Win"sam@two.test', 'a@two.test,sam@two.test', 'sam@two.test,x.test', 'sam@two.test;x', 'sam@two..test', 'sam@-two.test', 'sam@two.test\nBcc:x', '\u212Aim@two.test', 'sam@tw\u00f6.test',
  ]) assert.equal((await browser().post('signup/code', { email })).status, 400, String(email));
  for (const email of [undefined, null, '', ' ', 'sam']) assert.equal((await browser().post('signup/code', { email })).body.error, 'Please enter a valid email address');
  assert.equal(service.asked.length, 0);
  assert.equal((store.tables.usage_logs ?? []).length, 0, 'and it is not counted');
  const [one, email] = [browser(), "o'Neil+tag_1@mail.two-1.test"];
  assert.deepEqual([(await one.code(` ${email} `)).status, mailsTo(email.toLowerCase()).length], [200, 1], 'to the address as it is in the pass');
  assert.equal((await one.confirm(codeFor(email.toLowerCase()), email)).status, 200);
  assert.equal(service.accounts[0].email, email.toLowerCase());
});

test('the emails: plain words, nothing the visitor typed, and no code in the subject', async () => {
  await person({ email: 'member@two.test' });
  await browser().post('signup/code', { ...SIGN_UP, firstName: 'Win a prize', organizationName: 'http://bad.test', email: SAM });
  await browser().code('member@two.test');
  const [code, account] = [mailsTo()[0], mailsTo('member@two.test')[0]];
  for (const mail of [code, account]) {
    assert.deepEqual(Object.keys(mail).sort(), ['from', 'headers', 'html', 'subject', 'text', 'to']);
    assert.equal(mail.from, 'EDBAHN <admin@email.edbahn.app>');
    assert.doesNotMatch(JSON.stringify({ ...mail, to: '' }), /sam|member|two\.test|prize|bad/i);
    for (const part of [mail.text, mail.html]) assert.match(part, /If this wasn't you, you can ignore this email/);
  }
  assert.doesNotMatch(JSON.stringify([code.subject, code.headers, code.from]), new RegExp(codeFor()));
  assert.ok(code.html.includes(codeFor()) && !/href/.test(code.html));
  assert.match(code.text, /works for 10 minutes/);
  assert.equal(CODE_SECONDS, 600);
  assert.deepEqual(account.html.match(/href="[^"]*"/g), ['href="http://localhost:8081/api/auth/login"'], 'the page to sign in, for everybody the same');
  const rows = store.tables.usage_logs.filter(({ provider }) => provider === 'resend');
  assert.equal(rows.length, 2);
  for (const row of rows) assert.deepEqual([row.action, row.inputSize, row.success, row.organizationId ?? null, row.userId ?? null, row.errorCode ?? null], ['signup_code', 1, true, null, null, null], 'like every other email, without who it was for');
});

test('without a code sent to this browser nothing is checked, and nobody is asked', async () => {
  await person({ email: 'member@two.test' });
  for (const email of ['member@two.test', 'nobody@two.test', undefined]) assert.equal((await browser().confirm('111111', email)).body.reason, 'old');
  const one = browser();
  await one.code();
  assert.equal((await one.confirm(codeFor(), 'member@two.test')).body.reason, 'old', 'a code for another address');
  assert.equal(asked('GET').length, 0);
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
    const early = browser();
    Object.assign(accountOf(SAM), { email_verified: false, password: 'their own' });
    early.jar.set('edbahn_signup', codeSentCookie({ email: SAM, code: '012345', emailId: 1000 }).split(';')[0].split(/=(.*)/s)[1]); // sent before there was a record
    assert.equal((await early.confirm('012345')).body.reason, 'account');
    assert.deepEqual([early.jar.size, asked('PUT').length, accountOf(SAM).password, everything()], [0, 0, 'their own', before]);
  });
}

test('a pass that is refused ends; one that was only sent stays, so the code still works', async () => {
  const refused = await proven();
  accountOf(SAM).email_verified = false;
  assert.deepEqual([(await refused.complete()).status, refused.jar.size], [403, 0]);
  const one = browser();
  await one.code();
  assert.deepEqual([(await one.complete()).status, one.jar.size], [403, 1]);
  assert.equal((await one.confirm(codeFor())).status, 200);
  // A code that can't be sent ends nothing: the sign-up can still be finished
  service.instead = (what) => (what === 'POST /emails' ? refusal(500, 'x') : undefined);
  assert.equal((await one.code()).status, 503);
  service.instead = undefined;
  assert.equal((await one.complete()).status, 200);
});

test('a database error in any step: a plain answer, and only its code in the log', async () => {
  const fail = async () => { throw Object.assign(new Error('refused Sam S sam@two.test'), { code: 'P2010', meta: { email: SAM } }); };
  const logs = () => LOGS.flatMap((name) => console[name].mock.calls.map((call) => inspect(call.arguments))).join('\n');
  for (const [table, call, path] of [
    ['user', 'findMany', 'confirm'], ['user', 'findMany', 'complete'], ['organizations', 'create', 'complete'], ['sub_organizations', 'create', 'complete'], ['subscriptions', 'create', 'complete'], ['organization_memberships', 'upsert', 'complete'],
  ]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
    const one = browser();
    await one.code();
    if (path === 'complete') await one.confirm(codeFor());
    store.db[table][call] = fail;
    if (path === 'confirm') assert.equal((await browser().code('new@two.test')).status, 500);
    const { status, body } = path === 'complete' ? await one.complete() : await one.confirm(codeFor());
    assert.deepEqual([status, body], [500, { error: 'Something went wrong. Please try again in a moment.' }], `${table}.${call}`);
  }
  store = createSchemaDb(twoOrganizations());
  await person({ workos_user_id: 'w-1' });
  service = { accounts: [{ object: 'user', id: 'w-1', email: SAM, email_verified: true }], memberships: [], asked: [] };
  store.db.organizations.create = fail;
  const { status, body } = await browser('w-1').post('onboarding/complete', { organizationName: 'New' });
  assert.deepEqual([status, body], [500, { error: 'Something went wrong. Please try again in a moment.' }], 'onboarding/complete');
  assert.match(logs(), /P2010/);
  assert.doesNotMatch(logs(), /sam|two\.test|refused/i);
});

test('a sign-up somebody left halfway can be started again, by whoever reads the emails', async () => {
  const stranger = browser();
  await stranger.code();
  await stranger.confirm(wrongFor());
  const owner = await proven();
  assert.equal((await stranger.complete()).status, 403);
  assert.equal((await owner.complete()).status, 200);
  assert.deepEqual([accountOf(SAM).password, service.accounts.length], [SIGN_UP.password, 1]);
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

/** What there is of the new person and their organization: records, organizations, parts, subscriptions, and at the service */
const newOnes = () => {
  const mine = users().filter(({ workos_user_id: id }) => id === 'w-1');
  const made = store.tables.organizations.filter(({ createdBy }) => mine.some(({ id }) => id === createdBy));
  const of = (table) => store.tables[table].filter(({ organizationId }) => made.some(({ id }) => id === organizationId)).length;
  return [mine.length, made.length, of('sub_organizations'), of('subscriptions'), of('organization_memberships'), service.memberships.length];
};

test('whichever step of the sign-up fails: the same browser sends it again and it goes on, nothing twice', async () => {
  const down = (what) => () => { service.instead = (one) => (one === what ? refusal('down') : undefined); return () => { service.instead = undefined; }; };
  const broken = (table, call) => () => { const was = store.db[table][call]; store.db[table][call] = async () => { throw new Error('x'); }; return () => { store.db[table][call] = was; }; };
  for (const [what, fail, expected] of [
    ['the organization at the service', down('POST /organizations'), 503],
    ['the organization', broken('organizations', 'create'), 500],
    ['its part', broken('sub_organizations', 'create'), 500],
    ['the subscription', broken('subscriptions', 'create'), 500],
    ['the look-up of memberships', down('GET /user_management/organization_memberships'), 503],
    ['the membership', down('POST /user_management/organization_memberships'), 503],
    ['the membership here', broken('organization_memberships', 'upsert'), 500],
  ]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
    const one = await proven();
    const repair = fail();
    const { status, body } = await one.complete();
    assert.equal(status, expected, what);
    assert.match(body.error?.message ?? body.error, /try again in a moment/, what);
    assert.deepEqual([named(SAM).info.onboardingComplete, named(SAM).sub_organizationId, one.jar.has('edbahn_session')], [false, null, false], what);
    repair();
    assert.equal((await one.complete()).status, 200, what);
    assert.deepEqual([newOnes(), named(SAM).info.onboardingComplete], [[1, 1, 1, 1, 1, 1], true], what);
    assert.equal((await one.complete()).status, 403, 'and then the pass is used');
  }
});

test('a sign-up that stopped halfway is gone on with only by the browser it was made in', async () => {
  const one = await proven();
  const pass = one.jar.get('edbahn_signup');
  service.instead = (what) => (what === 'POST /organizations' ? refusal('down') : undefined);
  assert.equal((await one.complete()).status, 503);
  service.instead = undefined;
  const account = accountOf(SAM);
  const before = everything();
  const withPass = (cookie) => { const other = browser(); other.jar.set('edbahn_signup', cookie.split(';')[0].split(/=(.*)/s)[1]); return other; };
  const nameless = `x=${encodeURIComponent(encrypt({ use: 'signup', address: hash(SAM), until: Date.now() + 60_000, userId: account.id }))}`;
  for (const [what, cookie] of [['another sign-up', signupPassCookie({ email: SAM, userId: account.id })], ['a pass without an id', nameless]]) {
    assert.equal((await withPass(cookie).complete({ password: 'Another-password-1' })).status, 409, what);
  }
  assert.doesNotMatch(JSON.stringify(named(SAM)), new RegExp(readSignupPass({ headers: { cookie: `edbahn_signup=${pass}` } }, SAM).id), 'the record has only a fingerprint of it');
  await person({ email: 'pat@two.test', password: 'pending_invitation', isActive: false });
  named('pat@two.test').email = 'Sam@Two.test';
  assert.equal((await one.complete({ password: 'Another-password-1' })).status, 409, 'somebody was invited in between, in capitals');
  users().pop();
  for (const [what, change] of [['switched off', { isActive: false }], ['in an organization since', { sub_organizationId: 1001 }], ['finished, and removed since', { info: { ...named(SAM).info, onboarding: { ...named(SAM).info.onboarding, state: 'done' } } }]]) {
    const was = { ...named(SAM) };
    Object.assign(named(SAM), change);
    one.jar.set('edbahn_signup', pass);
    assert.equal((await one.complete({ password: 'Another-password-1' })).status, 409, what);
    Object.assign(named(SAM), was);
  }
  assert.deepEqual([everything(), account.password], [before, SIGN_UP.password]);

  // Later, signed in with the new password: the onboarding goes on with the same record
  const later = browser(account.id);
  assert.equal((await later.post('onboarding/complete', { organizationName: 'New', selectedPlan: 'professional' })).status, 200);
  assert.deepEqual(newOnes(), [1, 1, 1, 1, 1, 1]);
});

test('no step starts after eight and a half seconds, so that there is an answer in time; the next try goes on', async (t) => {
  for (const [what, prepare, send] of [
    ['a sign-up', proven, (one) => one.complete()],
    ['an onboarding', async () => { await person({ workos_user_id: 'w-1', isActive: true }); newAccount({ email: SAM, email_verified: true }); return browser('w-1'); }, (one) => one.post('onboarding/complete', { organizationName: 'New', selectedPlan: 'essential' })],
  ]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
    const one = await prepare();
    service.instead = (request) => void (request === 'POST /organizations' && t.mock.timers.tick(8501));
    assert.equal((await send(one)).status, 503, what);
    assert.deepEqual([asked('POST /user_management/organization_memberships').length, named(SAM).sub_organizationId ?? null], [0, null], what);
    service.instead = undefined;
    assert.equal((await send(one)).status, 200, what);
    assert.deepEqual(newOnes(), [1, 1, 1, 1, 1, 1], what);
  }
});

test('a field of another kind: a sentence that names it, before anything is asked or changed, and the sign-up can go on', async (t) => {
  const one = await proven();
  const before = [service.asked.length, structuredClone(store.tables.user)];
  for (const [field, says] of [['firstName', 'The first name'], ['lastName', 'The last name'], ['email', 'The email address'], ['password', 'The password'], ['selectedPlan', 'The plan'],
    ['organizationName', 'The name of the organization'], ['industry', 'The industry'], ['teamSize', 'The size of the team'], ['contactEmail', 'The contact\'s email address']]) {
    for (const value of [5, ['Made-up-1'], { a: 'Made-up-1' }, 'Made-up-1\0', 'Made-up-1'.repeat(2000)]) {
      const { status, body } = await one.complete({ [field]: value });
      assert.deepEqual([status, Object.keys(body.details.fields)], [400, [field]], `${field} ${inspect(value).slice(0, 40)}`);
      assert.ok(body.error.startsWith(says) && !JSON.stringify(body).includes('Made-up'), body.error);
    }
  }
  assert.deepEqual([service.asked.length, store.tables.user], before);
  const logged = JSON.stringify(LOGS.flatMap((name) => console[name].mock.calls.map((call) => call.arguments)));
  assert.ok(!logged.includes('Made-up'));
  // What is missing is said in the words of the page, as before
  for (const [given, says] of [[{ password: undefined }, 'Password must be at least 10 characters'], [{ email: '' }, 'Email is required'], [{ firstName: ' ' }, 'First name is required'], [{ organizationName: null }, 'Organization name is required']]) {
    const { status, body } = await one.complete(given);
    assert.deepEqual([status, body.error], [400, says]);
  }
  assert.equal((await one.complete()).status, 200);
});

test('for one person: named after them, with a team of one', async () => {
  const one = await proven();
  const { status, body: { details, organization } } = await one.complete({ isIndividual: 'perhaps' });
  assert.deepEqual([status, details, organization], [400, { fields: { isIndividual: 'Whether it is one person isn\'t a yes or a no' } }, undefined]);
  const { body } = await one.complete({ isIndividual: true, organizationName: '', teamSize: '1' });
  const { title, type, info } = store.tables.organizations.find(({ id }) => id === body.organization.id);
  assert.deepEqual([title.includes('Sam'), type, info.teamSize], [true, 'individual', '1']);
});

test('only the two plans that somebody can choose by themselves', async () => {
  for (const [given, expected] of [['enterprise', 'essential'], [undefined, 'essential'], ['professional', 'professional']]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
    const { status, body } = await (await proven()).complete({ selectedPlan: given });
    assert.deepEqual([status, body.selectedPlan, store.tables.subscriptions.find((row) => row.organizationId === body.organization.id)?.planId], [200, expected, expected], inspect(given));
  }
});

test('an invitation that comes in while the sign-up is running: a plain answer, and the invitation stays as it is', async () => {
  const invited = () => person({ password: 'pending_invitation', isActive: false });
  const inCapitals = async () => { await invited(); named(SAM).email = 'Sam@Two.test'; };
  for (const [what, when] of [
    ['before the record is made, in capitals', () => { service.instead = (one) => { if (one.startsWith('PUT')) { service.instead = undefined; return void inCapitals(); } }; }],
    ['before the record is made', () => { service.instead = (one) => { if (one.startsWith('PUT')) { service.instead = undefined; return void invited(); } }; }],
    ['at the same moment', () => { const { create } = store.db.user; store.db.user.create = async (args) => { store.db.user.create = create; await invited(); return create(args); }; }],
  ]) {
    store = createSchemaDb(twoOrganizations());
    service = { accounts: [], memberships: [], sessions: [], factors: [], asked: [] };
    const one = await proven();
    when();
    const { status, body } = await one.complete();
    assert.deepEqual([status, /or use the link in your invitation/.test(body.error), one.jar.size], [409, true, 0], what);
    const theirs = users().filter(({ email }) => email.toLowerCase() === SAM);
    assert.deepEqual([theirs.map(({ password }) => password), asked('POST /organizations').length], [['pending_invitation'], 0], what);
  }
});

test('the payment service is down or slow: the sign-up is done all the same, and the page is not waited for', async () => {
  payment = async () => { throw Object.assign(new Error('Their words about sam@two.test'), { type: 'StripeConnectionError' }); };
  const one = await proven();
  const { status, body } = await one.complete();
  assert.deepEqual([status, body.checkoutUrl, one.jar.has('edbahn_session')], [200, null, true]);
  const given = { organizationId: body.organization.id, planId: 'essential' };
  payment = () => new Promise(() => {});
  assert.equal(await firstCheckout({ ...given, until: Date.now() + 50 }), null);
  let count = 0;
  payment = async () => { count += 1; return { url: 'x' }; };
  assert.equal(await firstCheckout({ ...given, until: Date.now() - 1 }), null);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(count, 0, 'no time left: not asked');
  assert.deepEqual([await firstCheckout({ ...given, planId: 'none', until: Date.now() + 5000 }), count], [null, 0]);
  assert.equal(await firstCheckout({ ...given, until: Date.now() + 5000 }), 'x');
  assert.doesNotMatch(LOGS.flatMap((name) => console[name].mock.calls.map((call) => inspect(call.arguments))).join(), /sam|two\.test/);
});

test('no code, address, password or text of the service in a log, an answer or a cookie', async () => {
  const seen = [];
  const one = browser();
  const keep = async (request) => { const { body, headers } = await request; seen.push(JSON.stringify([body, headers])); };
  for (const instead of [undefined, () => refusal(500, 'x'), () => refusal('down'), () => refusal(422, 'x')]) {
    anHourLater();
    service.instead = undefined;
    await one.code();
    service.instead = instead;
    await keep(one.confirm(codeFor()));
    await keep(one.code());
    await keep(one.confirm('000000'));
  }
  anHourLater();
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
  for (const secret of [SAM, 'sam%40', SIGN_UP.password, 'Their words']) assert.ok(!all.includes(secret), `${secret} in: ${seen.find((text) => text.includes(secret))}`);
  // Standing by itself: an encrypted cookie can hold any six digits by chance
  assert.doesNotMatch(all, new RegExp(`(?<![\\w-])${code}(?![\\w-])`));
  for (const file of ['pages/api/onboarding/complete.js', 'pages/api/signup/complete.js', 'lib/onboarding/onboardingFlow.js', 'lib/onboarding/onboardingAnswer.js', 'lib/onboarding/onboardingFinish.js', 'lib/signup/provenAddress.js']) {
    const logs = readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8').match(/console\.\w+\(.*/g);
    assert.deepEqual(logs.filter((log) => /['`], /.test(log) && !/, reasonOf\(\w+\)\)/.test(log)), [], `${file}: a status or a code`);
  }
  // Nor in a readable form inside the pass
  for (const [line, fields, seconds] of [
    [codeSentCookie({ email: SAM, code: '012345', emailId: 5 }), ['address', 'emailId', 'seal', 'until', 'use'], CODE_SECONDS],
    [signupPassCookie({ email: SAM, userId: 'w-1' }), ['address', 'id', 'until', 'use', 'userId'], SIGNUP_PASS_SECONDS],
  ]) {
    const pass = readSignupPass({ headers: { cookie: line.split(';')[0] } }, SAM);
    assert.deepEqual(Object.keys(pass).sort(), fields);
    // Not in the fingerprint itself: that is random text, which can hold any three letters by chance
    const { seal, ...rest } = pass;
    assert.doesNotMatch(JSON.stringify(rest), /sam|two|012345/i);
    if (fields.includes('seal')) assert.match(seal, /^[\w-]{43}$/, 'neither the code nor the address');
    for (const part of ['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${seconds}`]) assert.ok(line.includes(part), part);
  }
});

const ADMIN = 'user_platformAdmin1';
test('while sign-ups are paused only a platform admin can try one, and nothing of their own changes', async () => {
  await import('../../src/lib/signup/signupPause.js');
  globalThis.pauseSignups(true);
  const waits = async (userId) => {
    const one = browser(userId);
    for (const path of ['signup/code', 'signup/confirm', 'signup/complete', 'onboarding/confirm-email']) {
      for (const sent of [{ ...SIGN_UP, code: '123456' }, {}, undefined]) {
        const { status, body, headers } = await one.post(path, sent);
        assert.deepEqual([status, body.paused, headers['Retry-After']], [503, true, '3600'], `${path} for ${userId}, with ${sent ? Object.keys(sent).length : 'no'} fields`);
      }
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
  newAccount({ email: SAM, password: 'their own' });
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
  assert.equal((await confirm(wrongFor())).body.reason, 'wrong');
  assert.deepEqual(everything(), before);

  await person({ email: 'member@two.test', workos_user_id: 'w-member' });
  await one.code('member@two.test');
  assert.match(mailsTo('member@two.test')[0].subject, /already have/, 'somebody else\'s account');
  await one.code('other@two.test');
  assert.equal((await confirm(codeFor('other@two.test'), 'other@two.test')).status, 409, 'the code of another address');
  assert.equal((await complete()).status, 403);
  await one.code();
  assert.deepEqual((await confirm(codeFor())).body, { confirmed: true });
  assert.deepEqual([one.jar.has('edbahn_signup'), accountOf(SAM).password], [false, 'their own'], 'they keep their password');
  assert.equal((await complete()).status, 200);
  assert.equal(store.tables.organizations.filter((row) => row.title === 'New').length, 1);
});
