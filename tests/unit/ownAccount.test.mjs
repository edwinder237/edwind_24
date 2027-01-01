// Run with: node --test tests/unit/ownAccount.test.mjs
// Who asks for their own account: one that is gone at the sign-in service ends the session, and a service that
// doesn't answer means "try again". The real routes behind the real checks; only the services are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const ME = 'own-workos-user';
const SERVICE_WORDS = 'words of the service own-user@example.test';
const account = () => Response.json({ object: 'user', id: ME, email: 'own-user@example.test', email_verified: true, first_name: 'Own', last_name: 'user' });
let accountAnswer = account;
const list = () => Response.json({ object: 'list', data: [{ object: 'organization_membership', id: 'own-workos-member-user', user_id: ME, organization_id: 'own-workos-org', status: 'active', role: { slug: 'admin' } }], list_metadata: {} });
let listAnswer = list;
let sent; // to change the account there
let askedFor; // whose account that was
globalThis.fetch = async (request, { method, body } = {}) => {
  const { pathname } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/organization_memberships')) return listAnswer();
  if (pathname.startsWith('/user_management/users/') && method === 'PUT') { sent.push(JSON.parse(body)); askedFor.push(pathname); }
  if (pathname.startsWith('/user_management/users/')) return accountAnswer();
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');

const ROUTES = [['GET', 'user'], ['GET', 'user/profile'], ['POST', 'auth/refresh-user']];

async function call(method, route, body = {}, { query = {} } = {}) {
  const { default: handler } = await import(`../../src/pages/api/${route}.js`);
  const res = makeRes();
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: ME, sessionId: 'made-up' })}; csrf-token=made-up; edwind_current_org=${encodeURIComponent(encrypt({ organizationId: 'own-org' }))}`;
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  const cleared = [res.headers['set-cookie'] ?? res.headers['Set-Cookie'] ?? []].flat().filter((one) => one.startsWith(`${SESSION_COOKIE_NAME}=;`));
  return { status: res.statusCode, body: res.body, endsSession: cleared.length > 0 };
}

let lines;
test.beforeEach(async (t) => {
  lines = [];
  for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, (...words) => { lines.push(words.map((word) => (typeof word === 'string' ? word : JSON.stringify(word))).join(' ')); });
  const tables = twoOrganizations();
  for (const one of tables.subscriptions) Object.assign(one, { stripeSubscriptionId: null, stripeCustomerId: null });
  store = createSchemaDb(tables);
  accountAnswer = account;
  listAnswer = list;
  sent = [];
  askedFor = [];
  await invalidateClaimsCache(ME);
  // The session check knows the person from here on, as it does for some minutes
  assert.equal((await call('GET', 'user')).status, 200);
});

for (const [method, route] of ROUTES) {
  test(`${route}: with the account there, the person gets their answer`, async () => {
    const { status, body, endsSession } = await call(method, route);
    assert.deepEqual([status, (body.user ?? body).email, endsSession], [200, 'own-user@example.test', false]);
  });

  test(`${route}: an account that is gone ends the session`, async () => {
    accountAnswer = () => Response.json({ code: 'entity_not_found', message: SERVICE_WORDS }, { status: 404 });
    const before = structuredClone(store.tables);
    const says = 'Your account no longer exists. Please sign in again.';
    assert.deepEqual(await call(method, route), { status: 401, body: { error: says, message: says, code: 'UNAUTHORIZED', statusCode: 401 }, endsSession: true });
    assert.deepEqual(store.tables, before);
  });

  test(`${route}: a service that doesn't answer means "try again", and the session stays`, async () => {
    const failures = [
      () => { throw new TypeError(SERVICE_WORDS); },
      ...[400, 401, 403, 429, 500, 503].map((status) => () => Response.json({ code: 'made_up', message: SERVICE_WORDS }, { status }))
    ];
    for (const failure of failures) {
      accountAnswer = failure;
      lines = [];
      assert.deepEqual(await call(method, route), { status: 503, body: { error: 'Service temporarily unavailable, try again', code: 'SERVICE_UNAVAILABLE', statusCode: 503 }, endsSession: false });
      assert.match(lines.join('\n'), /The account could not be read/);
      assert.doesNotMatch(lines.join('\n'), /words of|@example/);
    }
  });
}

test('a refresh that can\'t read the memberships is no empty list: "try again", and everything stays as it was', async () => {
  const before = structuredClone(store.tables);
  const { body: known } = await call('GET', 'user');
  for (const failure of [() => { throw new TypeError(SERVICE_WORDS); }, ...[400, 429, 500].map((status) => () => Response.json({ message: SERVICE_WORDS }, { status }))]) {
    listAnswer = failure;
    assert.deepEqual(await call('POST', 'auth/refresh-user'), { status: 503, body: { error: 'Service temporarily unavailable, try again', code: 'SERVICE_UNAVAILABLE', statusCode: 503 }, endsSession: false });
    listAnswer = list;
    assert.deepEqual([store.tables, (await call('GET', 'user')).body], [before, known]);
  }
  assert.doesNotMatch(lines.join('\n'), /words of|@example/);
});

const mine = () => store.tables.user.find(({ workos_user_id }) => workos_user_id === ME);

test('a name is saved there and here, and the rest without asking the service', async () => {
  assert.equal((await call('PUT', 'user/profile', { lastName: 'Another', phone: '1' })).status, 200);
  assert.deepEqual([sent, mine().lastName, mine().info.phone], [[{ last_name: 'Another' }], 'Another', '1']);
  accountAnswer = () => { throw new TypeError(SERVICE_WORDS); };
  assert.equal((await call('PUT', 'user/profile', { phone: '2' })).status, 200);
  assert.deepEqual([sent.length, mine().info.phone], [1, '2']);
});

test('a name that the service doesn\'t have isn\'t saved here either, and the person reads that', async () => {
  const before = structuredClone(mine());
  for (const failure of [() => { throw new TypeError(SERVICE_WORDS); }, () => Response.json({ message: SERVICE_WORDS }, { status: 500 })]) {
    accountAnswer = failure;
    for (const name of [{ firstName: 'Another' }, { lastName: 'Another' }]) {
      const { status, body: { error }, endsSession } = await call('PUT', 'user/profile', { ...name, phone: '3' });
      assert.deepEqual([status, error, endsSession], [503, 'Your changes could not be saved. Please try again in a few minutes.', false]);
      assert.deepEqual(mine(), before);
    }
  }
  assert.doesNotMatch(lines.join('\n'), /words of|@example/);
});

test('a name that is no text or too long is refused before the service is asked', async () => {
  const before = structuredClone(mine());
  for (const name of [{ evil: 1 }, ['Another'], 5, true, 'x'.repeat(101)]) {
    for (const field of ['firstName', 'lastName']) {
      const { status, body } = await call('PUT', 'user/profile', { [field]: name, phone: '4' });
      assert.deepEqual([status, Object.keys(body.details.fields)], [400, [field]]);
    }
  }
  assert.deepEqual([sent, mine()], [[], before]);
  assert.equal((await call('PUT', 'user/profile', { firstName: 'x'.repeat(100), lastName: '' })).status, 200);
  assert.deepEqual([sent, mine().firstName.length, mine().lastName], [[{ first_name: 'x'.repeat(100) }], 100, before.lastName]);
});

test('another account\'s id in the request changes nobody but the person who is signed in', async () => {
  const others = () => store.tables.user.filter(({ workos_user_id }) => workos_user_id !== ME);
  const before = structuredClone(others());
  const other = others().find(({ workos_user_id }) => workos_user_id);
  const ids = { id: other.id, userId: other.workos_user_id, workos_user_id: other.workos_user_id, email: other.email };
  assert.equal((await call('PUT', 'user/profile', { ...ids, firstName: 'Another' }, { query: ids })).status, 200);
  assert.deepEqual([askedFor, mine().firstName, others()], [[`/user_management/users/${ME}`], 'Another', before]);
});

test('all that the two pages send is kept as it was sent', async () => {
  const notificationSettings = { emailOnProjectUpdate: false, emailOnNewParticipant: true, emailOnEventReminder: true, emailOnReportReady: false };
  const given = { phone: '5', countryCode: '+44', timezone: 'Europe/London', designation: '', skills: ['a', 'b'], bio: 'Long\ntext' };
  assert.equal((await call('PUT', 'user/profile', given)).status, 200);
  assert.equal((await call('PUT', 'user/profile', { notificationSettings })).status, 200);
  const { body } = await call('GET', 'user/profile');
  assert.deepEqual(Object.fromEntries(Object.keys(given).map((name) => [name, body[name]])), given);
  assert.deepEqual({ ...body.notificationSettings }, notificationSettings);
});
