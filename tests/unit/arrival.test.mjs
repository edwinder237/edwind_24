// Run with: node --test tests/unit/arrival.test.mjs
// A first sign-in that doesn't prove the address: an invited person proves it with a code from an email
// and comes in; everybody else gets the same words, after the same time, and learns nothing. The
// sign-in service and the mail service are imitated here; the tests read the code in the email.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { inspect } from 'node:util';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
register(`data:text/javascript,${encodeURIComponent(`export const load = async (url, context, next) => {
  const loaded = await next(url, context);
  // Of the sign-in callback only what runs on the server, not its screen
  if (url.endsWith('/pages/callback.js')) return { ...loaded, source: String(loaded.source).replace(/^import .* from '(react|@mui.material)';$/gm, '').replace(/const CallbackPage = [^]*?(?=async function completeSignIn)/, 'const CallbackPage = null;') };
  return loaded;
};`)}`);
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up';
process.env.WORKOS_COOKIE_PASSWORD = 'made-up-'.repeat(10);
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();

const SAM = 'sam@two.test';
const token = `x.${Buffer.from(JSON.stringify({ sid: 's-now', permissions: [] })).toString('base64')}.x`;
let store;
let service; // the sign-in service: what it knows, what it was asked, and what it answers instead
const list = (data, after = null) => ({ object: 'list', data, list_metadata: { before: null, after } });
const refusal = (http, code = 'x') => ({ http, code, statusCode: http, name: code, message: `Their words about ${SAM}` });
/** One page of a list, as the service gives it */
function pageOf(all, query) {
  const from = query.get('after') ? all.findIndex((one) => one.id === query.get('after')) + 1 : 0;
  const page = all.slice(from, from + Number(query.get('limit')));
  return list(structuredClone(page), from + page.length < all.length ? page.at(-1).id : null);
}
const account = (id) => service.accounts.find((one) => one.id === id);
const answers = {
  'POST /emails': () => ({ id: 'mail-1' }),
  'GET /user_management/invitations': (_, query) => list(service.invitations.filter(({ email }) => email.toLowerCase() === query.get('email').toLowerCase())),
  'GET /user_management/organization_memberships': (_, query) => list(service.memberships.filter(({ user_id: id }) => id === query.get('user_id'))),
  'GET /user_management/users/w-1/auth_factors': (_, query) => pageOf(service.factors, query),
  'POST /user_management/sessions/revoke': ({ session_id: id }) => { const one = service.sessions.find((session) => session.id === id && session.status === 'active'); if (!one) return refusal(400); one.status = 'ended'; return {}; },
};
globalThis.fetch = async (request, options = {}) => {
  const { pathname, searchParams } = new URL(String(request?.url ?? request));
  if (!(options.signal instanceof AbortSignal) && pathname.includes('/users/')) service.unlimited = true;
  const body = options.body ? JSON.parse(options.body) : undefined;
  const what = `${options.method ?? 'GET'} ${pathname}`;
  service.asked.push([what, body]);
  let given = await service.instead?.(what, body);
  const [, id, more] = pathname.match(/^\/user_management\/users\/([^/]+)(\/sessions)?$/) ?? [];
  if (!given && more) given = pageOf(service.sessions.filter(({ user_id: whose }) => whose === id), searchParams);
  const factor = what.match(/^DELETE \/auth\/factors\/([^/]+)$/)?.[1];
  if (!given && factor) { service.factors = service.factors.filter((one) => one.id !== factor); return new Response(null, { status: 204 }); }
  if (!given && id && !more) given = account(id) ? (options.method === 'PUT' ? Object.assign(account(id), body) : account(id)) : refusal(404, 'entity_not_found');
  const accepts = pathname.match(/^\/user_management\/invitations\/([^/]+)\/accept$/)?.[1];
  if (!given && accepts) {
    const invitation = service.invitations.find((one) => one.id === accepts);
    const { id: whose } = service.accounts.find(({ email }) => email.toLowerCase() === invitation.email.toLowerCase());
    Object.assign(invitation, { state: 'accepted', accepted_user_id: whose });
    service.memberships.push({ object: 'organization_membership', id: `m-${accepts}`, user_id: whose, organization_id: invitation.organization_id, status: 'active', role: { slug: 'member' } });
    given = invitation;
  }
  const { http = 200, ...answer } = given ?? answers[what]?.(body, searchParams) ?? list([]);
  if (http === 'down') throw new Error(`Their words about ${SAM}`);
  return Response.json(answer, { status: http });
};
useAsSharedClient(() => store);
const { getServerSideProps } = await import('../../src/pages/callback.js');
const { LIMITS: QUESTION } = await import('../../src/lib/auth/signInService.js');
const { createSignInState, stateCookieName } = await import('../../src/lib/auth/signInState.js');
const { ANSWER_AFTER } = await import('../../src/lib/signup/arrival.js');
const { ARRIVAL_SECONDS, readArrival } = await import('../../src/lib/signup/arrivalPass.js');
const { createUser } = await import('../../src/lib/users/newUsers.js');
const { LIMIT_PROVIDER } = await import('../../src/lib/usage/limitRows.js');
const { LIMITS, SIGN_IN } = await import('../../src/lib/signup/signupLimits.js');

const LOGS = ['log', 'info', 'warn', 'error'];
let clock = Date.now(); // each test starts a day after the last one, when nobody is over a limit any more
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: clock += 24 * 60 * 60 * 1000 });
  for (const name of LOGS) t.mock.method(console, name, () => {});
  begin();
});
/** Nobody but the two organizations; and somebody who made an account with this address, and a password */
function begin({ email = SAM, method = 'Password' } = {}) {
  store = createSchemaDb(twoOrganizations());
  service = { accounts: [{ object: 'user', id: 'w-1', email, email_verified: false, password: 'typed in' }], invitations: [], memberships: [], sessions: [], factors: [], asked: [], method };
}
const asked = (what) => service.asked.filter(([one]) => one.startsWith(what));
const mails = () => asked('POST /emails').map(([, mail]) => mail);
const codeFor = () => mails().at(-1).text.match(/^[0-9]{6}$/m)[0];
const wrong = () => (codeFor() === '000000' ? '000001' : '000000');
const named = (email) => store.tables.user.find((row) => row.email === email);
const person = (values) => createUser(store.db, { email: SAM, firstName: 'Sam', lastName: 'S', password: 'x', info: {}, isActive: false, sub_organizationId: 1001, ...values });
const invitation = (values) => { const one = { object: 'invitation', id: `i-${service.invitations.length + 1}`, email: SAM, state: 'pending', accepted_user_id: null, organization_id: 'own-workos-org', ...values }; service.invitations.push(one); return one; };
const organization = () => store.tables.organizations.find(({ id }) => id === 'own-org');
/** As an administrator invites somebody: a record here, and an invitation at the service */
const invite = async () => { await person(); return invitation(); };
/** As the shared client does: a deleted record is found only when asked for */
function hideDeleted() {
  const { findUnique, findMany } = store.db.user;
  store.db.user.findUnique = async (args) => { const row = await findUnique(args); return row?.deletedAt ? null : row; };
  store.db.user.findMany = (args) => findMany({ ...args, where: { deletedAt: null, ...args.where } });
}
/** All that is in the database, without what is counted */
const everything = () => { const { usage_logs: _, ...rest } = structuredClone(store.tables); return rest; };
/** The emails with a code, as they are recorded */
const records = () => store.tables.usage_logs.filter(({ action }) => action === 'signin_code').map(({ inputSize, success, errorCode }) => [inputSize, success, errorCode ?? null]);
const logged = () => LOGS.flatMap((name) => console[name].mock.calls.map((call) => call.arguments.map((part) => (typeof part === 'string' ? part : inspect(part))).join(' ')));
/** Lets everything happen that waits for nothing but an answer */
const settle = async () => { for (let i = 0; i < 400; i += 1) await new Promise(setImmediate); };

function browser(caller = '192.0.2.1') {
  const jar = new Map();
  const fromElsewhere = new Set(); // the cookies that also go along on the way back from another website
  const keep = (lines) => {
    for (const line of [lines ?? []].flat()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      if (/SameSite=Lax/i.test(line)) fromElsewhere.add(name); else fromElsewhere.delete(name);
      if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) jar.delete(name); else jar.set(name, value);
    }
  };
  const cookies = (isFromElsewhere = false) => [...jar].filter(([name]) => !isFromElsewhere || fromElsewhere.has(name)).map(([name, value]) => `${name}=${value}`).join('; ');
  /** Comes back from the sign-in service: where to, and whether there is a session */
  const signIn = async (id = 'w-1') => {
    const state = createSignInState();
    const before = service.instead;
    service.sessions.push({ object: 'session', id: 's-now', user_id: id, status: 'active' });
    service.instead = (what, body) => (what === 'POST /user_management/authenticate' ? service.answersArrival ?? { user: account(id), authentication_method: service.method, access_token: token, refresh_token: 'r' } : before?.(what, body));
    const { redirect } = await getServerSideProps({ query: { code: 'code-in-the-address', state }, req: { method: 'GET', url: `/callback?code=code-in-the-address&state=${state}`, headers: { cookie: `${stateCookieName()}=${state}; ${cookies(true)}` } }, res: { setHeader: (_, value) => keep(value) } });
    service.instead = before;
    return [redirect.destination, jar.has('edbahn_session')];
  };
  const post = async (t, path, body) => {
    const { default: route } = await import(`../../src/pages/api/${path}.js`);
    const res = makeRes();
    let isDone = false;
    const going = route.POST({ method: 'POST', url: '/', query: {}, body, headers: { cookie: cookies(), 'x-vercel-forwarded-for': caller }, cookies: {} }, res).then(() => { isDone = true; });
    await settle();
    if (!isDone) t.mock.timers.tick(ANSWER_AFTER);
    await going;
    keep(res.headers['Set-Cookie']);
    return { status: res.statusCode, body: res.body, headers: res.headers };
  };
  return { jar, signIn, post, ask: (t, again = false) => post(t, 'signin/code', { again }), confirm: (t, code) => post(t, 'signin/confirm', { code }) };
}
const PAGE = ['/confirm-email', false];
const ASKED = { asked: true };

test('an invited person: a code from the email, one more sign-in, and they are in their organization', async (t) => {
  await invite();
  const before = everything();
  const one = browser();
  assert.deepEqual(await one.signIn(), PAGE);
  assert.equal(mails().length, 0, 'only the page asks for one');
  assert.deepEqual((await one.ask(t)).body, ASKED);
  assert.deepEqual([mails().length, mails()[0].to, mails()[0].subject], [1, [SAM], 'Confirm your email address for EDBAHN']);
  assert.match(mails()[0].text, /^Type this code on the sign-in page\. It works for 10 minutes\.$/m);
  assert.deepEqual([(await one.confirm(t, wrong())).body.reason, account('w-1').email_verified], ['wrong', false]);
  assert.deepEqual((await one.confirm(t, codeFor())).body, { confirmed: true });
  assert.deepEqual([account('w-1').email_verified, account('w-1').password, one.jar.size], [true, 'typed in', 1], 'proven, the password stays, and nobody is signed in by it');
  assert.deepEqual(everything(), before, 'nothing was made or changed here');

  assert.deepEqual(await one.signIn(), ['/projects', true]);
  const { id, workos_user_id: linked, isActive } = named(SAM);
  assert.deepEqual([linked, isActive, service.invitations[0].state], ['w-1', true, 'accepted']);
  assert.deepEqual(store.tables.organization_memberships.filter((row) => row.userId === id).map((row) => [row.organizationId, row.status, row.workos_role]), [['own-org', 'active', 'member']]);
  assert.equal(service.unlimited, undefined, 'each question about an account has a time limit');
});

// What fails while somebody arrives, and what the log says of it: which step, and a reason
const unreadable = `x.${Buffer.from(`s-now of ${SAM}, no JSON`).toString('base64')}.x`;
const breaks = (model, method, isIt = () => true) => {
  const asItWas = store.db[model][method];
  store.db[model][method] = async (args) => { if (!isIt(args)) return asItWas(args); throw Object.assign(new Error(`Their words about ${SAM}, w-1`), { code: 'P2024' }); };
};
const FAILURES = [
  ['the service refuses the code', () => { service.answersArrival = refusal(400, 'invalid_grant'); }, 'Error in callback:', '400 invalid_grant'],
  ['the service has no answer', () => { service.answersArrival = { http: 'down' }; }, 'Error in callback:', 'Error'],
  ['its token can\'t be read', () => { service.answersArrival = { user: account('w-1'), authentication_method: 'Password', access_token: unreadable, refresh_token: 'r' }; }, 'Error in callback:', 'SyntaxError'],
  ['it doesn\'t tell the organizations', () => { service.instead = (what) => (what.includes('organization_memberships') ? refusal(500, 'server_error') : null); }, 'Error fetching memberships:', '500 server_error'],
  ['the database fails at the permissions', () => breaks('organization_memberships', 'updateMany'), 'Error building claims:', 'P2024'],
  ['the database fails at the organization', () => breaks('organizations', 'findMany', ({ where }) => where.deletedAt), 'Error setting organization cookie:', 'P2024'],
];
for (const [name, fail, label, reason] of FAILURES) {
  test(`the log of an arrival has a step and a reason, nothing of the person: ${name}`, async (t) => {
    await person({ workos_user_id: 'w-1', isActive: true });
    account('w-1').email_verified = true;
    fail();
    await browser().signIn();
    const calls = console.error.mock.calls.map((call) => call.arguments).filter(([text]) => text === label);
    assert.equal(calls.length, 1, logged().join('\n'));
    assert.deepEqual([calls[0][1].reason, calls[0][1].route, calls[0][1].method], [reason, '/callback', 'GET']);
    assert.doesNotMatch(logged().join('\n'), /sam@two|two\.test|code-in-the-address|s-now|w-1|Their words|eyJ/);
  });
}

const PEOPLE = [
  // Who, what is there, and whether they get an email
  ['nobody knows them', () => {}, false],
  ['invited', invite, true],
  ['invited, in other capitals', async () => { await person({ email: 'x@two.test' }); named('x@two.test').email = 'Sam@Two.test'; invitation({ email: 'Sam@Two.test' }); }, true],
  ['invited, and the invitation is too old', async () => { (await person()); invitation({ state: 'expired' }); }, true],
  ['invited at the service only', () => invitation(), true],
  ['accepted, and the service doesn\'t say by whom', () => invitation({ state: 'accepted' }), true],
  ['a member at the service', () => service.memberships.push({ object: 'organization_membership', id: 'm-1', user_id: 'w-1', organization_id: 'own-workos-org', status: 'active', role: { slug: 'member' } }), true],
  ['a record of an account that is gone', () => person({ isActive: true, workos_user_id: 'w-gone' }), true],
  ['a member that is not active', () => service.memberships.push({ object: 'organization_membership', id: 'm-1', user_id: 'w-1', organization_id: 'own-workos-org', status: 'inactive', role: { slug: 'member' } }), false],
  ['a record of somebody else\'s account', async () => { await person({ isActive: true, workos_user_id: 'w-2' }); service.accounts.push({ object: 'user', id: 'w-2', email: 'two@two.test' }); invitation(); }, false],
  ['a record without an organization', () => person({ isActive: true, sub_organizationId: null }), false],
  ['switched off before they came', async () => { await invite(); named(SAM).info = { switchedOffAt: '2027-01-01T00:00:00Z' }; }, false],
  ['deleted', async () => { await invite(); named(SAM).deletedAt = new Date(); hideDeleted(); }, false],
  ['invited to an organization that is off', async () => { await invite(); organization().status = 'inactive'; }, false],
  ['invited to one that was deleted', async () => { await invite(); organization().deletedAt = new Date(); }, false],
  ['invited at the service only, to one that is off', () => { invitation(); organization().status = 'inactive'; }, false],
  ['invited to one that isn\'t ours', () => invitation({ organization_id: 'their-own' }), false],
  ['the invitation was taken back', () => invitation({ state: 'revoked' }), false],
  ['invited with another address', () => invitation({ email: 'pat@two.test' }), false],
];
// With an address that the service calls verified, and only the password of an older account: these are told
// before the page, as at any sign-in, that they can't come in
const REFUSED = { 'a record of somebody else\'s account': '/?error=authentication_failed', 'switched off before they came': '/?error=account_inactive', deleted: '/?error=account_inactive', 'invited to an organization that is off': '/?error=account_inactive', 'invited to one that was deleted': '/?error=account_inactive' };
/** Everybody of PEOPLE, with an address that isn't verified and with one that is */
const everybody = [false, true].flatMap((isVerified) => PEOPLE.filter(([who]) => !isVerified || !REFUSED[who])
  .map(([who, prepare, isExpected]) => [`${who}, ${isVerified ? '' : 'not '}verified`, prepare, isExpected || (isVerified && who === 'a record without an organization'), isVerified]));
test('the page, the words and the time are the same for everybody; only the email tells', async (t) => {
  const seen = new Set();
  for (const [what, prepare, isExpected, isVerified] of everybody) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin();
    account('w-1').email_verified = isVerified;
    await prepare();
    const before = everything();
    const one = browser();
    const said = [await one.signIn()];
    const sizes = [];
    for (const step of [() => one.ask(t), () => one.ask(t), () => one.ask(t, true), () => one.confirm(t, '000000x'), () => one.confirm(t, mails().length > 0 ? wrong() : '123456')]) {
      const begun = Date.now();
      const { status, body, headers } = await step();
      said.push([status, body, Object.keys(headers), Date.now() - begun]);
      sizes.push(one.jar.get('edbahn_arrival').length);
    }
    assert.equal(mails().length, isExpected ? 2 : 0, what);
    assert.deepEqual(everything(), before, `${what}: nothing is made or changed`);
    assert.equal(account('w-1').email_verified, isVerified, what);
    seen.add(JSON.stringify([said, sizes]));
    assert.deepEqual(records(), Array(isExpected ? 2 : 0).fill([1, true, null]), `${what}: only what goes out counts for everybody together`);
  }
  assert.equal(seen.size, 1, [...seen].join('\n'));
  const [[page, first, second, again, noCode, wrongCode]] = JSON.parse([...seen][0]);
  assert.deepEqual([page, first, again], [PAGE, [200, ASKED, ['Set-Cookie'], ANSWER_AFTER], [200, ASKED, ['Set-Cookie'], ANSWER_AFTER]]);
  assert.deepEqual(second, [200, ASKED, [], 0], 'the page opened again: the same code still works');
  assert.deepEqual([noCode[1].reason, wrongCode[1].reason], ['wrong', 'wrong']);
});

test('asking for a code says yes or no to a new one; anything else is refused, and nothing is sent', async (t) => {
  invitation();
  const one = browser();
  await one.signIn();
  const before = service.asked.length;
  await assert.rejects(one.ask(t, { again: 'made-up' }), ({ statusCode, message, details }) => statusCode === 400 && !message.includes('made-up') && Object.keys(details.fields)[0] === 'again');
  assert.equal(service.asked.length, before);
  assert.deepEqual((await one.ask(t, null)).body, ASKED, 'nothing said is no');
});

test('the answer comes after three seconds, whatever the mail service and the sign-in service do', async (t) => {
  const { default: route } = await import('../../src/pages/api/signin/code.js');
  // The record at the end: without an answer the email may have gone out, so it stays counted
  for (const [what, instead, line, recorded = [[1, true, null]]] of [
    ['quick', undefined, null],
    ['the mail service never answers', (request) => (request === 'POST /emails' ? new Promise(() => {}) : undefined), null],
    ['the mail service is down', (request) => (request === 'POST /emails' ? refusal('down') : undefined), /^An email of the sign-up could not be sent/],
    ['the mail service says no', (request) => (request === 'POST /emails' ? refusal(422) : undefined), /^An email of the sign-up could not be sent: 422/, [[0, false, '422 x']]],
    ['the invitations can\'t be looked up', (request) => (request.endsWith('/organization_memberships') ? refusal(400) : undefined), /^Whether somebody gets a code could not be looked up: 400/, []],
    ['nobody answers about the invitations', (request) => (request.endsWith('/invitations') ? new Promise(() => {}) : undefined), null, []],
  ]) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin();
    invitation();
    const one = browser();
    await one.signIn();
    for (const name of LOGS) console[name].mock.resetCalls();
    service.instead = instead;
    const res = makeRes();
    let isDone = false;
    const going = route.POST({ method: 'POST', url: '/', query: {}, body: {}, headers: { cookie: `edbahn_arrival=${one.jar.get('edbahn_arrival')}`, 'x-vercel-forwarded-for': '192.0.2.1' }, cookies: {} }, res).then(() => { isDone = true; });
    await settle();
    t.mock.timers.tick(ANSWER_AFTER - 1);
    await settle();
    assert.equal(isDone, false, `${what}: not before`);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(isDone, true, `${what}: and not later`);
    await going;
    assert.deepEqual([res.statusCode, res.body], [200, ASKED], what);
    if (line) assert.ok(logged().some((words) => line.test(words)), `${what}: ${logged()}`);
    assert.doesNotMatch(logged().join(), /sam|two\.test/, what);
    assert.deepEqual(records(), recorded, what);
  }
});

test('a code: only the newest, for ten minutes, and in the browser that signed in', async (t) => {
  await invite();
  const one = browser();
  await one.signIn();
  assert.equal((await one.confirm(t, '123456')).body.reason, 'old', 'none was asked for');
  await one.ask(t);
  const first = codeFor();
  do { await one.ask(t, true); } while (codeFor() === first && mails().length < LIMITS.send.address);
  assert.equal((await one.confirm(t, first)).body.reason, 'wrong', 'an older one');
  const other = browser('198.51.100.1');
  assert.deepEqual([(await other.confirm(t, codeFor())).status, (await other.ask(t)).status], [403, 403], 'a browser that didn\'t sign in');
  t.mock.timers.tick(10 * 60 * 1000);
  const late = await one.confirm(t, codeFor());
  assert.deepEqual([late.status, late.body.reason], [400, 'old']);
  // The page opened again: this one no longer works, so there is a new one
  const count = mails().length;
  await one.ask(t);
  assert.equal(mails().length, count + 1);
  // The same person in another browser, a little later: the newest counts, wherever it was asked for
  await other.signIn();
  const older = codeFor();
  await other.ask(t);
  assert.equal((await one.confirm(t, older)).body.reason, 'old');
  assert.deepEqual((await other.confirm(t, codeFor())).body, { confirmed: true });
});

test('after half an hour, or when the account was changed since: they sign in again', async (t) => {
  for (const [what, change, expected = [403, 'again', 'This took too long. Please sign in again.']] of [
    ['too late', () => t.mock.timers.tick(ARRIVAL_SECONDS * 1000)],
    ['too late, with a newer code', async (one) => { t.mock.timers.tick(ARRIVAL_SECONDS * 1000 - 60 * 1000); await one.ask(t, true); t.mock.timers.tick(60 * 1000); }],
    ['another address', () => { account('w-1').email = 'pat@two.test'; }],
    ['in with another browser since', async () => { await person({ email: 'x@two.test', workos_user_id: 'w-1', isActive: true }); service.sessions.push({ object: 'session', id: 's-1', user_id: 'w-1', status: 'active' }); }],
    ['the account is gone', () => { service.accounts = []; }],
    ['the service doesn\'t answer', () => { service.instead = () => refusal(503); }, [503, 'unavailable', 'We can\'t check the code right now. Please try again in a moment.']],
  ]) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin();
    await invite();
    const one = browser();
    await one.signIn();
    await one.ask(t);
    await change(one);
    const [code, count] = [codeFor(), mails().length];
    for (const { status, body } of [await one.ask(t, true), await one.confirm(t, code)]) assert.deepEqual([status, body.reason, body.error], expected, what);
    assert.equal(mails().length, count, what);
    assert.equal(asked('PUT').length, 0, what);
    assert.ok(service.sessions.every(({ id, status }) => id !== 's-1' || status === 'active'), `${what}: and nothing of theirs ends`);
  }
  begin();
  await invite();
  const one = browser();
  await one.signIn();
  await one.ask(t);
  account('w-1').email_verified = true;
  assert.deepEqual([(await one.confirm(t, codeFor())).body, await one.signIn()], [{ confirmed: true }, ['/projects', true]], 'verified since, but not in yet: the code still counts');
});

test('whoever made the account before them keeps nothing: every session ends, every second factor goes, and a password that wasn\'t typed in now stops working', async (t) => {
  for (const [method, keeps] of [['Password', true], ['MicrosoftOAuth', false], [null, false]]) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin({ method });
    await invite();
    service.sessions = Array.from({ length: 150 }, (_, i) => ({ object: 'session', id: `s-${i}`, user_id: 'w-1', status: i % 3 ? 'active' : 'ended' }));
    service.sessions.push({ object: 'session', id: 's-other', user_id: 'w-2', status: 'active' });
    service.factors = Array.from({ length: 101 }, (_, i) => ({ object: 'authentication_factor', id: `f-${i}`, type: 'totp', user_id: 'w-1' }));
    const one = browser();
    await one.signIn();
    await one.ask(t);
    assert.equal(service.factors.length, 101, 'nothing changes before the right code');
    assert.equal(account('w-1').password, 'typed in', 'nothing changes before the right code');
    assert.ok(service.sessions.some(({ id, status }) => id === 's-1' && status === 'active'));
    await one.confirm(t, codeFor());
    assert.deepEqual([account('w-1').email_verified, account('w-1').password === 'typed in'], [true, keeps], String(method));
    if (!keeps) assert.match(account('w-1').password, /^Aa1-[\w-]{43}$/);
    assert.deepEqual(service.sessions.filter(({ status }) => status === 'active').map(({ id }) => id), ['s-other'], String(method));
    assert.deepEqual(service.factors, [], String(method));
    // In this order: nobody can put a password, a session or a factor back in between
    const order = service.asked.map(([what, body]) => (what.startsWith('PUT') ? Object.keys(body).join() : what.split('/').at(what.startsWith('DELETE') ? -2 : -1)));
    const last = ['password', 'revoke', 'auth_factors', 'factors', 'email_verified'].filter((what) => what !== 'password' || !keeps).map((what) => order.lastIndexOf(what));
    assert.deepEqual([last.includes(-1), last], [false, last.toSorted((a, b) => a - b)], String(method));
  }
});

test('whichever step fails, the address stays unverified, and the same code works a moment later', async (t) => {
  for (const [what, fails] of [
    ['the password', (request, body) => request.startsWith('PUT') && body.password],
    ['the list of sessions', (request) => request.endsWith('/w-1/sessions')],
    ['the end of a session', (request) => request.endsWith('/sessions/revoke')],
    ['the list of second factors', (request) => request.endsWith('/w-1/auth_factors')],
    ['the end of a second factor', (request) => request.startsWith('DELETE /auth/factors/')],
    ['the address', (request, body) => request.startsWith('PUT') && body.email_verified],
  ]) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin({ method: 'MicrosoftOAuth' });
    await invite();
    const one = browser();
    await one.signIn();
    service.sessions.push({ object: 'session', id: 's-1', user_id: 'w-1', status: 'active' });
    service.factors = [{ object: 'authentication_factor', id: 'f-1', type: 'totp', user_id: 'w-1' }];
    await one.ask(t);
    service.instead = (request, body) => (fails(request, body) ? refusal(500) : undefined);
    const { status, body } = await one.confirm(t, codeFor());
    assert.deepEqual([status, body.reason, account('w-1').email_verified], [503, 'unavailable', false], what);
    service.instead = undefined;
    assert.deepEqual((await one.confirm(t, codeFor())).body, { confirmed: true }, what);
    assert.ok(!service.sessions.some((session) => session.status === 'active') && service.factors.length === 0, what);
  }
  service.instead = undefined;
});

/** An account that is verified at the service since `age` milliseconds, with what somebody else could still have of it */
function madeBefore({ method = 'GoogleOAuth', age = 60 * 60 * 1000, ...values } = {}) {
  begin({ method });
  Object.assign(account('w-1'), { email_verified: true, password: 'chosen by a stranger', created_at: new Date(Date.now() - age).toISOString(), ...values });
  service.sessions.push({ object: 'session', id: 's-1', user_id: 'w-1', status: 'active' }, { object: 'session', id: 's-other', user_id: 'w-2', status: 'active' });
  service.factors = [{ object: 'authentication_factor', id: 'f-1', type: 'totp', user_id: 'w-1' }];
}
const open = () => service.sessions.filter(({ status }) => status === 'active').map(({ id }) => id);
const CLEARS = /^PUT |^DELETE |\/w-1\/sessions$|auth_factors|revoke$/;
const cleared = () => service.asked.map(([what]) => what).filter((what) => CLEARS.test(what));

test('in for the first time with an address that was proven at the service: nothing of the account stays with anybody else', async () => {
  for (const [what, given] of [
    ['with Google', {}], ['with single sign-on', { method: 'SSO' }], ['with a link from the service', { method: 'MagicAuth' }],
    ['made half a minute ago', { age: 30000 }], ['the service doesn\'t say since when', { created_at: undefined }],
  ]) {
    for (const isKnown of [true, false]) { // with a record, or only with an invitation at the service
      madeBefore(given);
      await (isKnown ? invite() : invitation());
      const linked = [];
      service.instead = (request) => { if (CLEARS.test(request)) linked.push(named(SAM)?.workos_user_id ?? null, service.invitations[0].state); };
      const one = browser();
      assert.equal((await one.signIn())[1], true, what);
      assert.match(account('w-1').password, /^Aa1-[\w-]{43}$/, what);
      assert.deepEqual([open(), service.factors], [['s-other', 's-now'], []], `${what}: only the session of this sign-in stays`);
      assert.deepEqual([...new Set(linked)], [null, 'pending'], `${what}: before anything lets them in`);
      assert.deepEqual([named(SAM).workos_user_id, service.invitations[0].state], ['w-1', 'accepted'], what);
      // The next time nothing is asked or changed
      service.asked = [];
      service.instead = undefined;
      assert.equal((await one.signIn())[1], true, what);
      assert.deepEqual(cleared(), [], `${what}: only the first time`);
    }
  }
});

test('nothing is asked and nothing changes: for an account that was just made, and for somebody who may not come in', async () => {
  for (const [what, given, prepare = invite, goesIn = true] of [
    ['made in this sign-in', { age: 3000 }],
    ['made in this sign-in, with a password', { age: 9000, method: 'Password' }],
    ['made from the link in the invitation, a while after that was sent', { age: 9000, method: 'Password', email_verified: false }, async () => { await person(); invitation({ state: 'accepted', accepted_user_id: 'w-1' }); }],
    ['switched off', {}, () => person({ info: { switchedOffAt: '2030-01-01' } }), false],
    ['the record of somebody else', {}, async () => { service.accounts.push({ ...account('w-1'), id: 'w-7' }); await person({ workos_user_id: 'w-7', isActive: true }); }, false],
  ]) {
    madeBefore(given);
    await prepare();
    assert.equal((await browser().signIn())[1], goesIn, what);
    assert.deepEqual([cleared(), account('w-1').password], [[], 'chosen by a stranger'], what);
  }
});

test('whichever step of that fails: they are told to try again, nothing is linked, and the next sign-in does it all', async () => {
  for (const [what, fails] of [
    ['the password', (request) => request.startsWith('PUT')],
    ['the list of sessions', (request) => request.endsWith('/w-1/sessions')],
    ['the end of a session', (request) => request.endsWith('/sessions/revoke')],
    ['the list of second factors', (request) => request.endsWith('/w-1/auth_factors')],
    ['the end of a second factor', (request) => request.startsWith('DELETE /auth/factors/')],
  ]) {
    for (const answer of [refusal(500), refusal(400), refusal('down')]) {
      madeBefore();
      await invite();
      const before = everything();
      const one = browser();
      service.instead = (request) => (fails(request) ? answer : undefined);
      assert.deepEqual(await one.signIn(), ['/?error=authentication_failed', false], what);
      assert.deepEqual([everything(), service.invitations[0].state], [before, 'pending'], what);
      service.instead = undefined;
      assert.equal((await one.signIn())[1], true, what);
      assert.deepEqual([open().includes('s-1'), service.factors, account('w-1').password.length], [false, [], 47], what);
    }
  }
  assert.doesNotMatch(logged().join(), /sam|two\.test|stranger/);
});

/** Those who can come in with the password of an older account, once the address is proven */
const WITH_A_PASSWORD = [
  ['invited, and came without the link', invite],
  ['invited again, never in', async () => { await person(); invitation({ state: 'revoked' }); invitation(); }],
  ['invited, with an account they already had', async () => { await person(); invitation({ state: 'accepted', accepted_user_id: 'w-1' }); }],
  ['invited at the service only', () => invitation(), '/onboarding'],
  ['a record from before accounts had a number', () => person({ isActive: true, info: { onboardingComplete: true } })],
  ['a record without an organization', () => person({ isActive: true, sub_organizationId: null }), '/onboarding'],
  ['another account since', () => person({ isActive: true, workos_user_id: 'w-gone' })],
];
test('the password of an older account isn\'t enough the first time: a code, once, and then they are in', async (t) => {
  for (const [what, prepare, goesTo = '/projects'] of WITH_A_PASSWORD) {
    for (const [method, keeps] of [['Password', true], ['Passkey', false], [null, false]]) {
      t.mock.timers.tick(24 * 60 * 60 * 1000);
      madeBefore({ method });
      await prepare();
      const before = everything();
      const [one, other] = [browser(), browser('198.51.100.1')];
      assert.deepEqual(await one.signIn(), PAGE, what);
      assert.deepEqual([everything(), account('w-1').password, service.factors.length, open()], [before, 'chosen by a stranger', 1, ['s-1', 's-other']], `${what}: nothing is linked or taken away, and this session ended`);
      assert.deepEqual(await one.signIn(), PAGE, `${what}: signing in again isn't enough`);
      await one.ask(t);
      assert.deepEqual(await one.signIn(), PAGE, `${what}: nor is it that a code was sent`);
      await one.ask(t);
      assert.deepEqual((await one.confirm(t, codeFor())).body, { confirmed: true }, what);
      assert.deepEqual([everything(), account('w-1').password === 'chosen by a stranger', service.factors, open()], [before, keeps, [], ['s-other']], `${what}: only a password that was typed in stays`);
      assert.deepEqual(await other.signIn(), PAGE, `${what}: another browser doesn't know that the code was right`);
      const count = mails().length;
      assert.deepEqual(await one.signIn(), [goesTo, true], what);
      assert.equal(named(SAM).workos_user_id, 'w-1', what);
      service.asked = [];
      for (const again of [one, other, browser()]) assert.deepEqual(await again.signIn(), [goesTo, true], `${what}: never again`);
      assert.deepEqual([cleared(), mails().length === 0, one.jar.has('edbahn_arrival'), count], [[], true, false, 2], what);
    }
  }
});

test('a stranger with the password is never first, whenever they come', async (t) => {
  // The person comes in with Google. At each question that is asked meanwhile the stranger signs in too
  madeBefore();
  await invite();
  await browser().signIn();
  const steps = service.asked.length;
  assert.ok(steps > 8, String(steps));
  for (let at = 1; at <= steps; at += 1) {
    madeBefore();
    await invite();
    const stranger = browser('198.51.100.1');
    let count = 0;
    let came;
    service.instead = async (request) => {
      if (request.endsWith('/authenticate') || came || (count += 1) < at) return;
      came = [];
      service.method = 'Password';
      const { instead } = service;
      came = [await stranger.signIn(), named(SAM).workos_user_id ?? null];
      service.instead = instead;
      service.method = 'GoogleOAuth';
    };
    const [, isIn] = await browser().signIn();
    if (!came) continue; // no more questions than this
    const [answer, linked] = came;
    assert.deepEqual(answer, linked ? ['/projects', true] : PAGE, `at question ${at}`);
    assert.equal(isIn, true, `at question ${at}`);
    if (linked) assert.match(account('w-1').password, /^Aa1-/, 'by then the password they had no longer works');
  }
  t.mock.timers.tick(1);
});

test('that the code was right is only good for this account, with this address, for half an hour, and until they are in', async (t) => {
  const proven = async () => {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    madeBefore({ method: 'Password' });
    await invite();
    const one = browser();
    await one.signIn();
    await one.ask(t);
    await one.confirm(t, codeFor());
    return one;
  };
  const again = [403, 'again'];
  let one = await proven();
  const value = one.jar.get('edbahn_arrival');
  const pass = readArrival({ headers: { cookie: `edbahn_arrival=${value}` } });
  assert.deepEqual(Object.keys(pass).sort(), ['address', 'ends', 'isProven', 'use', 'userId']);
  assert.doesNotMatch(JSON.stringify(pass), /sam|two\.test/);
  for (const { status, body } of [await one.ask(t), await one.confirm(t, codeFor())]) assert.deepEqual([status, body.reason], again, 'no second code with it');
  assert.deepEqual(await one.signIn(), ['/projects', true]);
  // Kept by somebody, and used again
  one.jar.set('edbahn_arrival', value);
  service.asked = [];
  for (const { status, body } of [await one.ask(t), await one.confirm(t, '123456')]) assert.deepEqual([status, body.reason], again);
  assert.deepEqual(cleared(), []);

  one = await proven();
  service.accounts.push({ ...account('w-1'), id: 'w-7' });
  assert.deepEqual(await one.signIn('w-7'), PAGE, 'another account with the same address');
  one = await proven();
  account('w-1').email = 'pat@two.test';
  await person({ email: 'pat@two.test' });
  assert.deepEqual(await one.signIn(), PAGE, 'the same account with another address');
  one = await proven();
  t.mock.timers.tick(ARRIVAL_SECONDS * 1000);
  assert.deepEqual(await one.signIn(), PAGE, 'later');
  one = await proven();
  named(SAM).info = { switchedOffAt: '2030-01-01' };
  assert.deepEqual(await one.signIn(), ['/?error=account_inactive', false], 'switched off since');
});

test('a code right after an accepted invitation: the log says how old the account is, and nothing of whom', async () => {
  const minutes = (count) => new Date(Date.now() - count * 60 * 1000).toISOString();
  for (const [what, values, isNoted] of [
    ['just accepted', { accepted_at: minutes(1) }, true], ['long ago', { accepted_at: minutes(16) }, false],
    ['by another account', { accepted_at: minutes(1), accepted_user_id: 'w-2' }, false], ['not accepted', { state: 'pending', accepted_user_id: null }, false],
  ]) {
    madeBefore({ method: 'Password', age: 14000 });
    await person();
    invitation({ state: 'accepted', accepted_user_id: 'w-1', ...values });
    for (const name of LOGS) console[name].mock.resetCalls();
    assert.deepEqual(await browser().signIn(), PAGE, what);
    assert.deepEqual(logged(), [...(isNoted ? ['[sign-in] A code is asked for right after an invitation was accepted. The account is 14 seconds old.'] : []), '[sign-in] No session: the address is not proven yet.'], what);
  }
  madeBefore({ method: 'Password' });
  await invite();
  service.instead = (request) => (request.endsWith('/invitations') ? refusal(500) : undefined);
  assert.deepEqual(await browser().signIn(), PAGE, 'the page comes whatever the service says about that');
});

test('with a verified address and only a password, somebody who may not come in gets the same answer as with Google', async () => {
  for (const [what, prepare] of PEOPLE.filter(([who]) => REFUSED[who])) {
    for (const method of ['Password', 'GoogleOAuth']) {
      madeBefore({ method });
      await prepare();
      const before = everything();
      assert.deepEqual(await browser().signIn(), [REFUSED[what], false], `${what}, ${method}`);
      assert.deepEqual([everything(), cleared()], [before, []], `${what}, ${method}`);
    }
  }
});

test('somebody of the sign-in service who looks in as a person: only when that person is linked already', async () => {
  for (const [what, given, prepare] of [
    ['invited', {}, invite], ['invited, just made', { age: 0 }, invite], ['not verified', { email_verified: false }, invite], ['nobody knows them', {}, () => {}],
  ]) {
    madeBefore({ method: 'Impersonation', ...given });
    await prepare();
    const before = [everything(), structuredClone([service.accounts, service.invitations, service.memberships, service.factors])];
    const one = browser();
    assert.deepEqual([await one.signIn(), one.jar.size], [['/?error=authentication_failed', false], 0], what);
    assert.deepEqual([everything(), [service.accounts, service.invitations, service.memberships, service.factors]], before, what);
    assert.deepEqual(cleared(), [], `${what}: nothing is asked for or taken away`);
  }
  madeBefore();
  await invite();
  await browser().signIn();
  service.method = 'Impersonation';
  assert.deepEqual(await browser().signIn(), ['/projects', true], 'linked');
});

test('each question of the clean-up has a time limit, and all of it together too; the log says what it was', async (t) => {
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => { const one = new AbortController(); limits.push([ms, one]); return one.signal; });
  const { fetch } = globalThis;
  t.mock.method(globalThis, 'fetch', (url, options) => Promise.race([fetch(url, options), new Promise((_, reject) => { options?.signal?.addEventListener('abort', () => reject(options.signal.reason)); })]));
  let gone = 0;
  const { now } = performance;
  t.mock.method(performance, 'now', () => now.call(performance) + gone);
  // The password took most of the time for the whole clean-up, or none of it
  for (const [took, left] of [[0, QUESTION.question], [7500, 500]]) {
    limits.length = gone = 0;
    for (const name of LOGS) console[name].mock.resetCalls();
    madeBefore();
    await invite();
    const before = everything();
    // The service answers the first question of the clean-up and then no more
    service.instead = (request) => {
      if (request.startsWith('PUT')) gone += took;
      return request.endsWith('/w-1/sessions') ? new Promise(() => {}) : undefined;
    };
    const going = browser().signIn();
    await settle();
    const [limit, one] = limits.at(-1);
    assert.ok(limit <= left && limit > left - 400, `${took}: ${limits.map(([ms]) => ms)}`);
    one.abort(new DOMException('', 'TimeoutError'));
    assert.deepEqual([await going, everything()], [['/?error=authentication_failed', false], before], String(took));
    assert.deepEqual(logged().filter((line) => /could not|error/i.test(line)).map((line) => line.replace(/:[^:]*$/, '')), ['[sign-in] No session: what was on the account before could not be taken away'], String(took));
  }
});

test('the service was told that the address is verified, but doesn\'t say so: not confirmed', async (t) => {
  await invite();
  const one = browser();
  await one.signIn();
  await one.ask(t);
  service.instead = (request) => (request.startsWith('PUT') ? { ...account('w-1') } : undefined);
  assert.equal((await one.confirm(t, codeFor())).status, 503);
});

test('the limits: codes sent, and codes tried, also with the page opened again and again', async (t) => {
  await invite();
  const one = browser();
  await one.signIn();
  await one.ask(t);
  for (let i = 0; i < 10; i += 1) assert.equal((await one.ask(t)).status, 200, 'the page alone sends no second one');
  assert.equal(mails().length, 1);
  for (let i = 1; i < LIMITS.send.address; i += 1) assert.equal((await one.ask(t, true)).status, 200);
  const refused = await one.ask(t, true);
  assert.deepEqual([refused.status, refused.headers['Retry-After'], refused.body.error, mails().length], [429, '3600', 'Too many codes were asked for. Please try again in an hour.', LIMITS.send.address]);
  const most = LIMITS.try['address-network'];
  for (let i = 0; i < most; i += 1) assert.equal((await one.confirm(t, wrong())).status, 400);
  const { status, body } = await one.confirm(t, codeFor());
  assert.deepEqual([status, body.reason, account('w-1').email_verified], [429, 'limit', false], 'not even the right one');
  for (const row of store.tables.usage_logs) assert.doesNotMatch(JSON.stringify(row), /sam|two\.test|w-1|192\.0/);
});

/** Emails with a code that went out to others a moment ago */
const sentToOthers = (count) => { for (let i = 0; i < count; i += 1) (store.tables.usage_logs ??= []).push({ id: 5000 + i, provider: 'resend', action: 'signin_code', inputSize: 1, success: true, createdAt: new Date() }); };

test('no more room for everybody together: nobody is told, only the log says so', async (t) => {
  const seen = new Set();
  for (const [what, prepare, others, goesOut] of [
    ['expected, room', invite, SIGN_IN.most.hour - 1, true],
    ['expected, no room', invite, SIGN_IN.most.hour, false],
    ['not expected, room', () => {}, SIGN_IN.most.hour - 1, false],
    ['not expected, no room', () => {}, SIGN_IN.most.hour, false],
  ]) {
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    begin();
    await prepare();
    sentToOthers(others);
    const one = browser();
    await one.signIn();
    for (const name of LOGS) console[name].mock.resetCalls();
    const begun = Date.now();
    const { status, body, headers } = await one.ask(t);
    seen.add(JSON.stringify([status, body, Object.keys(headers), Date.now() - begun, one.jar.get('edbahn_arrival').length]));
    assert.equal((await one.confirm(t, goesOut ? wrong() : '123456')).body.reason, 'wrong', what);
    const isFull = what === 'expected, no room';
    assert.deepEqual([mails().length, records().slice(others)], [goesOut ? 1 : 0, goesOut ? [[1, true, null]] : isFull ? [[0, false, 'NO_ROOM']] : []], what);
    assert.deepEqual(logged(), isFull ? [`The sign-in sent ${others} emails in an hour and ${others} in a day: no more for now`] : [], what);
  }
  assert.equal(seen.size, 1, [...seen].join('\n'));
});

test('strangers can\'t use up the room of invited people, and many at once don\'t get more than there is', async (t) => {
  // Each from another network, with an address that nobody waits for
  for (let i = 0; i < SIGN_IN.most.day + 5; i += 1) {
    service.accounts.push({ object: 'user', id: `w-x${i}`, email: `x-${i}@two.test`, email_verified: false });
    const stranger = browser(`198.51.100.${i}`);
    await stranger.signIn(`w-x${i}`);
    assert.equal((await stranger.ask(t)).status, 200);
  }
  await invite();
  const one = browser();
  await one.signIn();
  await one.ask(t);
  assert.equal(mails().length, 1);

  store.tables.usage_logs = [];
  const { reserveEmail } = await import('../../src/lib/signup/signupLimits.js');
  const reserved = [];
  for (let i = 0; i < 3; i += 1) reserved.push(...await Promise.all(Array.from({ length: SIGN_IN.most.hour / 2 }, () => reserveEmail(store.db, SIGN_IN))));
  assert.equal(reserved.filter((id) => id !== null).length, SIGN_IN.most.hour);
  assert.equal(records().filter(([, success]) => success).length, SIGN_IN.most.hour);
});

test('an email that can\'t be recorded isn\'t sent, and nobody is told', async (t) => {
  await invite();
  const one = browser();
  await one.signIn();
  const { create } = store.db.usage_logs;
  store.db.usage_logs.create = async () => { throw Object.assign(new Error(`Their words about ${SAM}`), { code: 'P1001' }); };
  assert.deepEqual((await one.ask(t)).body, ASKED);
  assert.equal(mails().length, 0);
  assert.ok(logged().some((line) => line.startsWith('Whether somebody gets a code could not be looked up: P1001')), logged().join());
  store.db.usage_logs.create = create;
  await one.ask(t, true);
  assert.equal(mails().length, 1);
});

test('what the limits no longer need is deleted at the next code', async (t) => {
  await invite();
  const rowsAt = async (one) => { await one.signIn(); await one.ask(t); return store.tables.usage_logs.filter(({ provider }) => provider === LIMIT_PROVIDER).length; };
  const once = await rowsAt(browser());
  assert.ok(once > 0);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.equal(await rowsAt(browser()), once, 'only the new ones');
});

test('the cookie is no session, signs nobody up, and tells nothing', async (t) => {
  await invite();
  const one = browser();
  await one.signIn();
  await one.ask(t);
  const value = one.jar.get('edbahn_arrival');
  const pass = readArrival({ headers: { cookie: `edbahn_arrival=${value}` } });
  assert.deepEqual(Object.keys(pass).sort(), ['address', 'emailId', 'ends', 'isByPassword', 'seal', 'until', 'use', 'userId']);
  // Not in the fingerprint itself: that is random text, which can hold any three letters by chance
  const { seal, ...rest } = pass;
  assert.doesNotMatch(JSON.stringify(rest), new RegExp(`sam|two\\.test|${codeFor()}`));
  assert.match(seal, /^[\w-]{43}$/, 'neither the code nor the address');
  // The other way round too: the cookie of a sign-up is none for this
  const { readSignupPass, signupPassCookie } = await import('../../src/lib/signup/signupPass.js');
  assert.equal(readSignupPass({ headers: { cookie: `edbahn_signup=${value}` } }, SAM), null);
  const other = signupPassCookie({ email: SAM, userId: 'w-1' }).match(/=([^;]*)/)[1];
  assert.equal(readArrival({ headers: { cookie: `edbahn_arrival=${other}` } }), null);
  const { getVerifiedUserId } = await import('../../src/lib/auth/sessionIdentity.js');
  assert.equal(getVerifiedUserId({ headers: { cookie: `edbahn_arrival=${value}; edbahn_session=${value}` }, cookies: { edbahn_arrival: value } }) ?? null, null);
  assert.doesNotMatch(logged().join(), new RegExp(`sam|two\\.test|${codeFor()}`));
});

// Coming in without the link in the invitation, with an address the service calls verified by itself
test('a first sign-in accepts the open invitations of organizations here that are on, and no others', async () => {
  Object.assign(account('w-1'), { email_verified: true });
  service.method = 'GoogleOAuth';
  await person();
  store.tables.organizations.push({ id: 'off-org', title: 'Off', workos_org_id: 'off-workos-org', status: 'inactive' });
  const theirs = [invitation(), invitation({ organization_id: 'off-workos-org' }), invitation({ organization_id: 'their-own' }), invitation({ email: 'pat@two.test' }), invitation({ state: 'expired', organization_id: 'foreign-workos-org' })];
  assert.deepEqual(await browser().signIn(), ['/projects', true]);
  assert.deepEqual(theirs.map(({ state }) => state), ['accepted', 'pending', 'pending', 'pending', 'expired']);
  assert.equal(store.tables.organization_memberships.filter(({ userId }) => userId === named(SAM).id).length, 1);

  service.asked = [];
  theirs[4].state = 'pending';
  assert.deepEqual(await browser().signIn(), ['/projects', true]);
  assert.equal(asked('GET /user_management/invitations').length, 0, 'later ones are theirs to accept');
});

test('an invitation that can\'t be accepted: not in yet, and the next sign-in tries again', async () => {
  Object.assign(account('w-1'), { email_verified: true });
  service.method = 'GoogleOAuth';
  await invite();
  for (const what of ['GET /user_management/invitations', 'POST /user_management/invitations/i-1/accept']) {
    service.instead = (request) => (request === what ? refusal(500) : undefined);
    assert.deepEqual([await browser().signIn(), named(SAM).workos_user_id ?? null, named(SAM).isActive], [['/?error=authentication_failed', false], null, false], what);
  }
  service.instead = undefined;
  assert.deepEqual(await browser().signIn(), ['/projects', true]);
  assert.doesNotMatch(logged().join(), /sam|two\.test/);
});

test('somebody who is shut out accepts nothing', async () => {
  account('w-1').email_verified = true;
  const one = await invite();
  named(SAM).info = { switchedOffAt: '2027-01-01T00:00:00Z' };
  assert.deepEqual([await browser().signIn(), one.state], [['/?error=account_inactive', false], 'pending']);
});
