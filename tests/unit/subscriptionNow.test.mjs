// Run with: node --test tests/unit/subscriptionNow.test.mjs
// What the database has for a subscription counts at the next request, whichever server changed it. Only the
// time of the last comparison with Stripe is kept. The real routes behind the real checks; the sign-in service
// and Stripe are stand-ins.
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
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const ME = 'own-workos-user';
let myRole;
globalThis.fetch = async (request) => {
  const { pathname } = new URL(String(request?.url ?? request));
  if (pathname.endsWith('/organization_memberships')) return Response.json({ object: 'list', data: [{ object: 'organization_membership', id: 'own-workos-member-user', user_id: ME, organization_id: 'own-workos-org', status: 'active', role: { slug: myRole } }], list_metadata: {} });
  if (pathname.startsWith('/user_management/users/')) return Response.json({ object: 'user', id: ME, email: 'own-user@example.test', email_verified: true, first_name: 'Own', last_name: 'user' });
  throw new Error(`no test reaches the network: ${pathname}`);
};
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
globalThis.setTimeout = (...timer) => setTimeout(...timer).unref(); // nor does the limit on Stripe's answer
let now;
test.beforeEach((t) => {
  now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {});
});

let store;
useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { clearAllSubscriptionCaches, getOrgSubscription, invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const { withRequestMemory } = await import('../../src/lib/api/requestMemory.js');

const MINUTES = 60 * 1000;
const row = () => store.tables.subscriptions.find(({ organizationId }) => organizationId === 'own-org');
let reads;
let stripeAsks;
let askStripe;

/** One organization with this subscription; Stripe has the same one until a test says otherwise */
async function start(subscription = {}, role = 'admin') {
  const tables = twoOrganizations();
  tables.subscription_plans = ['essential', 'professional'].map((planId, index) => ({ id: index + 1, planId, name: planId, stripePriceId: `price_${planId}`, features: [], resourceLimits: { maxInstructors: index === 0 ? 0 : 50 } }));
  tables.subscriptions = [{ id: 1, organizationId: 'own-org', planId: 'professional', status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', stripePriceId: 'price_professional', trialEnd: null, cancelAt: null, customLimits: null, customFeatures: null, updatedAt: new Date(0), ...subscription }];
  tables.subscription_history = [];
  store = createSchemaDb(tables);
  myRole = role;
  for (const one of store.tables.organization_memberships) if (one.workos_membership_id === 'own-workos-member-user' || one.userId === 'own-user') one.workos_role = role;
  await invalidateClaimsCache(ME);
  clearAllSubscriptionCaches();
  reads = 0;
  const { findUnique } = store.db.subscriptions;
  store.db.subscriptions.findUnique = (args) => { reads += 1; return findUnique(args); };
  stripeAsks = 0;
  askStripe = async () => { throw Object.assign(new Error('down'), { type: 'StripeConnectionError' }); };
  getStripe().subscriptions.retrieve = async () => { stripeAsks += 1; return askStripe(); };
  getStripe().subscriptions.list = async () => { stripeAsks += 1; return { data: [] }; };
  getStripe().customers.search = async () => { stripeAsks += 1; return { data: [] }; };
}
async function call(method, route, { body = {}, query = {} } = {}) {
  const { default: handler } = await import(`../../src/pages/api/${route}.js`);
  const res = makeRes();
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: ME, sessionId: 'made-up' })}; csrf-token=made-up; edwind_current_org=${encodeURIComponent(encrypt({ organizationId: 'own-org' }))}`;
  await handler({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body };
}
const visit = async () => (await call('GET', 'courses/fetchCourses')).status;

test('a subscription that another server changed counts at the next request, in both directions', async () => {
  await start();
  assert.equal(await visit(), 200);
  for (const status of ['suspended', 'canceled']) {
    row().status = status;
    assert.equal(await visit(), 403, status);
    row().status = 'active';
    assert.equal(await visit(), 200, `${status}, and active again`);
  }
});

test('two organizations that are asked for in one request get each their own subscription', async () => {
  await start();
  store.tables.subscriptions.push({ ...row(), id: 'foreign-subscription', organizationId: 'foreign-org', planId: 'essential' });
  const both = () => Promise.all(['own-org', 'foreign-org'].map(async (id) => (await getOrgSubscription(id)).organizationId));
  await both(); // each is compared with Stripe now, and not again below
  reads = 0;
  await withRequestMemory(async () => {
    for (let again = 0; again < 2; again += 1) assert.deepEqual(await both(), ['own-org', 'foreign-org']);
    assert.equal(reads, 2, 'and each is read once');
    invalidateSubscriptionCache('foreign-org');
    await both();
    assert.equal(reads, 3, 'only the one that changed is read again');
  })();
});

test('a plan that another server changed gives its own limits at the next request, and is shown', async () => {
  await start();
  const add = async (name) => (await call('POST', 'instructors/createInstructor', { body: { firstName: name, lastName: 'N', email: `${name}@example.test` } })).status;
  assert.ok(await add('one') < 300);
  row().planId = 'essential';
  assert.equal(await add('two'), 403);
  assert.equal((await call('GET', 'user')).body.subscription.planId, 'essential');
  row().planId = 'professional';
  assert.ok(await add('three') < 300);
});

test('it is read once per request, however many ask for it', async () => {
  await start();
  await visit(); // compares with Stripe
  for (const [method, route, options] of [['GET', 'courses/fetchCourses'], ['POST', 'instructors/createInstructor', { body: { firstName: 'One', lastName: 'N', email: 'one@example.test' } }], ['GET', 'user']]) {
    reads = 0;
    assert.ok((await call(method, route, options)).status < 300, route);
    assert.equal(reads, 1, route);
  }
});

test('requests at the same time each have their own answer', async () => {
  await start();
  const request = (between) => withRequestMemory(async () => {
    const first = (await getOrgSubscription('own-org')).status;
    await between();
    return [first, (await getOrgSubscription('own-org')).status];
  })();
  // The first one has read it, and waits until the second is done
  const [hasRead, isDone] = [Promise.withResolvers(), Promise.withResolvers()];
  const first = request(() => { hasRead.resolve(); return isDone.promise; });
  await hasRead.promise;
  row().status = 'suspended';
  const second = await request(async () => {});
  isDone.resolve();
  assert.deepEqual([await first, second], [['active', 'active'], ['suspended', 'suspended']]);
});

test('after a change in the same request, the new one is read', async () => {
  await start();
  await withRequestMemory(async () => {
    await getOrgSubscription('own-org');
    row().status = 'past_due';
    assert.equal((await getOrgSubscription('own-org')).status, 'active');
    invalidateSubscriptionCache('own-org');
    assert.equal((await getOrgSubscription('own-org')).status, 'past_due');
  })();
});

test('Stripe is asked at most once in 15 minutes, also after a change and when it can not answer', async () => {
  for (const subscription of [{}, { status: 'trialing', trialEnd: new Date(Date.now() + 9e8) }, { stripeSubscriptionId: null }]) {
    await start(subscription);
    const before = structuredClone(row());
    assert.deepEqual(await Promise.all([visit(), visit(), visit()]), [200, 200, 200]);
    const once = stripeAsks;
    assert.ok(once > 0);
    invalidateSubscriptionCache('own-org');
    now += 14 * MINUTES;
    await visit();
    assert.equal(stripeAsks, once);
    now += 2 * MINUTES;
    await visit();
    assert.equal(stripeAsks, once * 2);
    assert.deepEqual(row(), before, 'Stripe had nothing to say, so nothing changes');
  }
});

test('what Stripe says counts in the same request, and stays', async () => {
  await start();
  askStripe = async () => ({ id: 'sub_1', customer: 'cus_1', status: 'canceled', canceled_at: 1700000000, metadata: { organizationId: 'own-org' }, cancel_at: null, cancel_at_period_end: false, trial_start: null, trial_end: null, latest_invoice: null, items: { data: [{ current_period_start: 1700000000, current_period_end: 1800000000, price: { id: 'price_professional', product: 'prod' } }] } });
  assert.deepEqual([await visit(), await visit()], [403, 403]);
  assert.equal(row().status, 'canceled');
});

test('who never paid is not looked up at Stripe, and works on; without a subscription as well', async () => {
  await start({ stripeCustomerId: null, stripeSubscriptionId: null });
  assert.deepEqual([await visit(), stripeAsks], [200, 0]);
  store.tables.subscriptions.length = 0;
  assert.deepEqual([await visit(), stripeAsks], [200, 0]);
});

test('a trial without a card that ends becomes Essential at the next request, once', async () => {
  await start({ status: 'trialing', trialEnd: new Date(now + 5 * MINUTES), stripeCustomerId: null, stripeSubscriptionId: null });
  await visit();
  assert.equal(row().status, 'trialing');
  row().trialEnd = new Date(Date.UTC(2020, 0, 1));
  for (const time of ['first', 'second']) {
    assert.equal(await visit(), 200, time);
    assert.deepEqual([row().planId, row().status, store.tables.subscription_history.length], ['essential', 'active', 1], time);
  }
});

test('the platform owner is not locked out by a subscription', async () => {
  await start({ status: 'suspended' }, 'owner');
  assert.equal(await visit(), 200);
});
