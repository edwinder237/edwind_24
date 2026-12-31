// Run with: node --test tests/unit/billingPeriodRoutes.test.mjs
// Calls the subscription list and sync routes with an in-memory database that follows
// the schema and a stand-in for Stripe: no network, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.NODE_ENV = 'production';
process.env.VERCEL_ENV = 'production';
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => { throw new Error('no network in tests'); };

const START = 1798761600; // 2027-01-01
const END = 1801440000; // 2027-02-01
const iso = seconds => new Date(seconds * 1000).toISOString();
const OLD_START = new Date('2026-11-11T00:00:00Z');
const OLD_END = new Date('2026-12-11T00:00:00Z');

let store;
useAsSharedClient(() => store);
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { getOrgSubscription, invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const list = (await import('../../src/pages/api/subscriptions/index.js')).default;
const sync = (await import('../../src/pages/api/subscriptions/sync.js')).default;
const changePlan = (await import('../../src/pages/api/subscriptions/change-plan.js')).default;
const platformChangePlan = (await import('../../src/pages/api/internal/organizations/[id]/change-plan.js')).default;
const portal = (await import('../../src/pages/api/subscriptions/billing-portal.js')).default;
const verify = (await import('../../src/pages/api/subscriptions/verify-checkout.js')).default;

// The billing period sits on the item in Stripe's newer versions, on the subscription in older ones
const NEWER = { items: { data: [{ current_period_start: START, current_period_end: END, price: { id: 'price_pro', product: 'prod' } }] } };
const OLDER = { current_period_start: START, current_period_end: END, items: { data: [{ price: { id: 'price_pro', product: 'prod' } }] } };
const NONE = { items: { data: [{ price: { id: 'price_pro', product: 'prod' } }] } };

function setup(shape, { row = true, priceFails = false, attached = true, afterChange } = {}) {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }],
    sub_organizations: [{ id: 1, title: 'S', organizationId: 'org-a' }],
    subscription_plans: [{ id: 1, planId: 'professional', name: 'Professional', stripePriceId: 'price_pro', stripeAnnualPriceId: 'price_pro_year', isActive: true, isPublic: true, features: [], resourceLimits: {} }],
    subscriptions: row
      ? [{ id: 1, organizationId: 'org-a', planId: 'professional', status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: attached ? 'sub_x' : null, stripePriceId: 'price_pro', currentPeriodStart: OLD_START, currentPeriodEnd: OLD_END, cancelAt: null }]
      : [],
    subscription_history: []
  });
  // The month's email count, which the list also returns; the stand-in has no aggregates
  store.db.usage_logs.aggregate = async () => ({ _sum: { inputSize: null }, _count: { _all: 0, inputSize: 0 } });
  invalidateSubscriptionCache('org-a');
  const subscription = { id: 'sub_x', customer: 'cus_1', status: 'active', metadata: { organizationId: 'org-a' }, cancel_at: null, cancel_at_period_end: false, trial_start: null, trial_end: null, latest_invoice: null, ...shape };
  const stripe = getStripe();
  stripe.subscriptions.retrieve = async () => structuredClone(subscription);
  stripe.subscriptions.list = async () => ({ data: [structuredClone(subscription)] });
  stripe.subscriptions.update = async () => structuredClone(Object.assign(subscription, afterChange));
  stripe.checkout.sessions.retrieve = async () => ({ status: 'complete', metadata: { organizationId: 'org-a' }, customer: 'cus_1', subscription: structuredClone(subscription) });
  stripe.customers.search = async () => ({ data: [{ id: 'cus_1', metadata: { organizationId: 'org-a' } }] });
  stripe.prices.retrieve = async () => {
    if (priceFails) throw new Error('price down');
    return { unit_amount: 4900, currency: 'cad', recurring: { interval: 'month' } };
  };
}

async function call(route, method, { query = {}, body = {} } = {}) {
  const res = makeRes();
  res.redirect = target => { res.redirectedTo = target; return res; };
  const original = console.error;
  console.error = () => {};
  try {
    await route[method]({ method, query, body, cookies: {}, platformAdmin: { userId: 'owner' }, orgContext: { organizationId: 'org-a', subOrganizationIds: [1], userId: 'u1' } }, res);
  } finally {
    console.error = original;
  }
  return res;
}
const bodyOf = res => res.body;
const storedRow = () => store.db.subscriptions.findUnique({ where: { organizationId: 'org-a' } });

for (const [name, shape] of [['on the item', NEWER], ['on the subscription', OLDER]]) {
  test(`sync stores the billing period Stripe gives ${name}`, async () => {
    setup(shape);
    const body = bodyOf(await call(sync, 'POST'));
    assert.equal(body.success, true);
    assert.equal(body.message, undefined);
    const row = await storedRow();
    assert.equal(row.currentPeriodStart.toISOString(), iso(START));
    assert.equal(row.currentPeriodEnd.toISOString(), iso(END));
  });

  test(`the list gives the period and the payment dates ${name}`, async () => {
    setup(shape);
    const { subscription } = bodyOf(await call(list, 'GET'));
    assert.equal(subscription.nextPaymentDate, iso(END));
    assert.equal(subscription.latestPaymentDate, iso(START));
    assert.equal(new Date(subscription.currentPeriodEnd).toISOString(), iso(END));
    assert.equal(new Date(subscription.currentPeriodStart).toISOString(), iso(START));
  });
}

test('sync without a period from Stripe keeps the stored dates and says so', async () => {
  setup(NONE);
  const body = bodyOf(await call(sync, 'POST'));
  assert.equal(body.success, true);
  assert.match(body.message, /stored dates were kept/);
  const row = await storedRow();
  assert.deepEqual([row.currentPeriodStart, row.currentPeriodEnd], [OLD_START, OLD_END]);
});

test('sync without a period and without a stored subscription saves nothing and says so', async () => {
  setup(NONE, { row: false });
  const body = bodyOf(await call(sync, 'POST'));
  assert.equal(body.success, false);
  assert.match(body.message, /was not saved/);
  assert.equal(await storedRow(), null);
  setup(NEWER, { row: false });
  assert.equal(bodyOf(await call(sync, 'POST')).success, true);
  assert.equal((await storedRow()).currentPeriodEnd.toISOString(), iso(END));
});

test('without a period from Stripe the list invents no payment date', async () => {
  setup(NONE);
  const { subscription } = bodyOf(await call(list, 'GET'));
  assert.equal(subscription.nextPaymentDate, null);
  assert.equal(subscription.latestPaymentDate, null);
  assert.equal(new Date(subscription.currentPeriodEnd).toISOString(), OLD_END.toISOString());
});

test('the latest payment is the paid invoice when there is one, and a failing price keeps the dates', async () => {
  setup({ ...NEWER, latest_invoice: { status_transitions: { paid_at: START + 60 } } }, { priceFails: true });
  const { subscription } = bodyOf(await call(list, 'GET'));
  assert.equal(subscription.latestPaymentDate, iso(START + 60));
  assert.equal(subscription.nextPaymentDate, iso(END));
});

test('the list shows a scheduled end from Stripe even when the stored row has none', async () => {
  setup({ ...NEWER, cancel_at: END, cancel_at_period_end: true });
  const { subscription } = bodyOf(await call(list, 'GET'));
  assert.equal(subscription.cancelAtPeriodEnd, true);
  assert.equal(new Date(subscription.cancelAt).toISOString(), iso(END));
});

const YEAR_END = 1830297600; // 2028-01-01
const annual = period => ({ items: { data: [{ id: 'si_1', ...period, price: { id: 'price_pro_year', product: 'prod' } }] } });
const monthly = { items: { data: [{ id: 'si_1', current_period_start: START, current_period_end: END, price: { id: 'price_pro', product: 'prod' } }] } };

test('a change from monthly to annual stores and answers the annual period', async () => {
  setup(monthly, { afterChange: annual({ current_period_start: START, current_period_end: YEAR_END }) });
  const body = bodyOf(await call(changePlan, 'POST', { body: { planId: 'professional', interval: 'annual' } }));
  assert.equal(body.success, true);
  assert.equal(body.subscription.currentPeriodEnd, iso(YEAR_END));
  const row = await storedRow();
  assert.equal(row.currentPeriodEnd.toISOString(), iso(YEAR_END));
  assert.equal(row.currentPeriodStart.toISOString(), iso(START));
  assert.equal(row.stripePriceId, 'price_pro_year');
});

test('a plan change without a period from Stripe keeps the stored dates', async () => {
  setup(monthly, { afterChange: annual({}) });
  const body = bodyOf(await call(changePlan, 'POST', { body: { planId: 'professional', interval: 'annual' } }));
  assert.equal(body.subscription.currentPeriodEnd, OLD_END.toISOString());
  const row = await storedRow();
  assert.deepEqual([row.currentPeriodStart, row.currentPeriodEnd], [OLD_START, OLD_END]);
});

test('the automatic sync stores the period of the subscription it attaches, or keeps the stored one', async () => {
  setup(NEWER, { attached: false });
  await call(list, 'GET');
  let row = await storedRow();
  assert.equal(row.stripeSubscriptionId, 'sub_x');
  assert.equal(row.currentPeriodStart.toISOString(), iso(START));
  assert.equal(row.currentPeriodEnd.toISOString(), iso(END));

  setup(NONE, { attached: false });
  await call(list, 'GET');
  row = await storedRow();
  assert.equal(row.stripeSubscriptionId, 'sub_x');
  assert.deepEqual([row.currentPeriodStart, row.currentPeriodEnd], [OLD_START, OLD_END]);
});

test('after a checkout the period is stored for a new and for an existing subscription', async () => {
  for (const row of [true, false]) {
    setup(NEWER, { row });
    const res = await call(verify, 'GET', { query: { session_id: 'cs_1' } });
    assert.match(res.redirectedTo, /checkout=success/);
    const stored = await storedRow();
    assert.equal(stored.stripeSubscriptionId, 'sub_x');
    assert.equal(stored.currentPeriodEnd.toISOString(), iso(END));
  }
});

test('after a checkout without a period, stored dates stay and none is made up', async () => {
  setup(NONE, { attached: false });
  await call(verify, 'GET', { query: { session_id: 'cs_1' } });
  const stored = await storedRow();
  assert.equal(stored.stripeSubscriptionId, 'sub_x');
  assert.deepEqual([stored.currentPeriodStart, stored.currentPeriodEnd], [OLD_START, OLD_END]);

  setup(NONE, { row: false });
  const res = await call(verify, 'GET', { query: { session_id: 'cs_1' } });
  assert.equal(await storedRow(), null);
  // The billing tab, which says that the subscription is not set up yet
  assert.equal(res.redirectedTo, '/organization-settings?tab=billing&checkout=unfinished');
});

test('a plan Stripe has changed is answered as changed, even with no date anywhere', async () => {
  setup(monthly, { afterChange: annual({}) });
  store.db.subscriptions.findUnique = (find => async args => ({ ...(await find(args)), currentPeriodEnd: null }))(store.db.subscriptions.findUnique);
  const res = await call(changePlan, 'POST', { body: { planId: 'professional', interval: 'annual' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.subscription.currentPeriodEnd, null);
});

test('the platform owner\'s plan change stores the period Stripe gives, and never makes one up', async () => {
  const input = { query: { id: 'org-a' }, body: { planId: 'professional', interval: 'annual' } };
  setup(monthly, { afterChange: annual({ current_period_start: START, current_period_end: YEAR_END }) });
  let body = bodyOf(await call(platformChangePlan, 'PUT', input));
  assert.equal(body.success, true);
  assert.equal(body.subscription.currentPeriodEnd, iso(YEAR_END));
  assert.equal((await storedRow()).currentPeriodEnd.toISOString(), iso(YEAR_END));

  setup(monthly, { afterChange: annual({}) });
  body = bodyOf(await call(platformChangePlan, 'PUT', input));
  assert.equal(body.subscription.currentPeriodEnd, OLD_END.toISOString());
  const row = await storedRow();
  assert.deepEqual([row.currentPeriodStart, row.currentPeriodEnd], [OLD_START, OLD_END]);

  setup(monthly, { afterChange: annual({}) });
  store.db.subscriptions.findUnique = (find => async args => ({ ...(await find(args)), currentPeriodEnd: null }))(store.db.subscriptions.findUnique);
  const res = await call(platformChangePlan, 'PUT', input);
  assert.deepEqual([res.statusCode, res.body.subscription.currentPeriodEnd], [200, null]);
});

test('a checkout that could not be checked never lands on a success page', async () => {
  const UNCHECKED_PAGE = '/organization-settings?tab=billing&checkout=unchecked';
  const visit = () => call(verify, 'GET', { query: { session_id: 'cs_1' } });
  const session = answer => { getStripe().checkout.sessions.retrieve = async () => answer(); };

  setup(NEWER, { row: false });
  session(() => { throw Object.assign(new Error('down'), { type: 'StripeConnectionError' }); });
  assert.equal((await visit()).redirectedTo, UNCHECKED_PAGE);
  session(() => { throw Object.assign(new Error('No such session: cs_1'), { code: 'resource_missing' }); });
  assert.equal((await visit()).redirectedTo, UNCHECKED_PAGE);
  session(() => ({ status: 'complete', metadata: {}, customer: 'cus_1', subscription: null }));
  assert.equal((await visit()).redirectedTo, UNCHECKED_PAGE);
  assert.equal(await storedRow(), null);

  setup(NEWER, { row: false });
  store.db.subscriptions.findUnique = async () => { throw new Error('database down'); };
  assert.equal((await visit()).redirectedTo, UNCHECKED_PAGE);

  setup(NEWER);
  session(() => ({ status: 'open' }));
  assert.equal((await visit()).redirectedTo, '/checkout-required');
});

test('the sync route says that nothing was found and leaves the row as it is', async () => {
  setup(NEWER);
  const before = await storedRow();
  getStripe().subscriptions.retrieve = async () => { throw Object.assign(new Error('none'), { code: 'resource_missing' }); };
  const res = await call(sync, 'POST');
  assert.deepEqual([res.statusCode, res.body.success, res.body.canceled], [200, false, undefined]);
  assert.match(res.body.message, /Nothing was changed/);
  assert.deepEqual(await storedRow(), before);
});

test('the sync route answers 502 when Stripe fails, without its details, and leaves the row as it is', async () => {
  setup(NEWER);
  const before = await storedRow();
  getStripe().subscriptions.retrieve = async () => { throw Object.assign(new Error('secret detail'), { type: 'StripeConnectionError' }); };
  const res = await call(sync, 'POST');
  assert.equal(res.statusCode, 502);
  assert.doesNotMatch(JSON.stringify(res.body), /secret detail/);
  assert.deepEqual(await storedRow(), before);
});

test('no route changes a suspended organization\'s status, and a late payment stays one', async () => {
  const visits = [() => call(sync, 'POST'), () => call(verify, 'GET', { query: { session_id: 'cs_1' } }), () => call(list, 'GET')];
  for (const visit of visits) {
    for (const attached of [true, false]) {
      setup(NEWER, { attached });
      await store.db.subscriptions.update({ where: { organizationId: 'org-a' }, data: { status: 'suspended' } });
      invalidateSubscriptionCache('org-a');
      await visit();
      assert.equal((await storedRow()).status, 'suspended');
    }
    setup({ ...NEWER, status: 'past_due' });
    await visit();
    assert.deepEqual([(await storedRow()).status, (await storedRow()).stripeSubscriptionId], ['past_due', 'sub_x']);
  }
});

test('the sync, the return from a checkout and the check on page load store a scheduled end', async () => {
  for (const visit of [() => call(sync, 'POST'), () => call(verify, 'GET', { query: { session_id: 'cs_1' } }), () => call(list, 'GET')]) {
    setup({ ...NEWER, cancel_at: END }, { attached: false });
    await visit();
    assert.equal((await storedRow()).cancelAt?.toISOString(), iso(END));
  }
});

test('the sync route says that a subscription ended, and does not call it a success', async () => {
  setup({ ...NEWER, status: 'canceled' });
  getStripe().subscriptions.list = async () => ({ data: [] });
  const res = await call(sync, 'POST');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: false, canceled: true, message: 'This subscription has ended at Stripe.' });
  const row = await storedRow();
  assert.deepEqual([row.status, row.stripeSubscriptionId], ['canceled', null]);
});

test('the check on page load follows the shared rule: Stripe\'s own end date, and every field', async () => {
  const load = () => call(list, 'GET');
  setup({ ...NEWER, status: 'canceled', canceled_at: START });
  getStripe().subscriptions.list = async () => ({ data: [] });
  await load();
  let row = await storedRow();
  assert.deepEqual([row.status, row.stripeSubscriptionId, row.canceledAt.toISOString()], ['canceled', null, iso(START)]);
  const [entry] = await store.db.subscription_history.findMany({});
  assert.deepEqual([entry.eventType, entry.changedBy, entry.metadata], ['canceled', 'auto_sync', { source: 'page_load_check', previousSubscriptionId: 'sub_x' }]);

  setup({ ...NEWER, status: 'past_due' });
  await load();
  row = await storedRow();
  assert.deepEqual([row.status, row.currentPeriodEnd.toISOString()], ['past_due', iso(END)]);
});

test('the check on page load still lets go of an id Stripe does not know, and keeps the row when Stripe fails', async () => {
  setup(NEWER);
  getStripe().subscriptions.retrieve = async () => { throw Object.assign(new Error('none'), { code: 'resource_missing' }); };
  await call(list, 'GET');
  let row = await storedRow();
  assert.deepEqual([row.status, row.stripeSubscriptionId], ['active', null]);

  setup(NEWER);
  const before = await storedRow();
  getStripe().subscriptions.retrieve = async () => { throw Object.assign(new Error('down'), { type: 'StripeConnectionError' }); };
  await call(list, 'GET');
  assert.deepEqual(await storedRow(), before);
});

test('the check on page load answers with the row it just brought in line, also the next time', async () => {
  for (const [status, id] of [['past_due', 'sub_x'], ['canceled', null]]) {
    setup({ ...NEWER, status });
    getStripe().subscriptions.list = async () => ({ data: [] });
    for (const time of ['first', 'remembered']) {
      const answer = await getOrgSubscription('org-a');
      assert.deepEqual([answer.status, answer.stripeSubscriptionId, answer.plan.planId], [status, id, 'professional'], time);
    }
  }
});

test('the sync route looks at every customer of the organization, not only the first', async () => {
  const mine = id => ({ id, metadata: { organizationId: 'org-a' } });
  for (const customers of [['cus_empty', 'cus_paid'], ['cus_paid', 'cus_empty']]) {
    setup(NEWER, { row: false });
    const stripe = getStripe();
    const paid = { ...(await stripe.subscriptions.retrieve('sub_x')), customer: 'cus_paid' };
    const asked = [];
    stripe.customers.search = async (params, options) => {
      assert.equal(options.timeout, 5000);
      return { data: customers.map(mine) };
    };
    stripe.subscriptions.retrieve = async () => structuredClone(paid);
    stripe.subscriptions.list = async ({ customer }) => { asked.push(customer); return { data: customer === 'cus_paid' ? [structuredClone(paid)] : [] }; };
    assert.equal((await call(sync, 'POST')).body.success, true);
    assert.deepEqual(asked, customers);
    const row = await storedRow();
    assert.deepEqual([row.stripeCustomerId, row.stripeSubscriptionId], ['cus_paid', 'sub_x']);
  }
});

test('nobody changes a plan or opens the billing page of what is marked as somebody else\'s', async () => {
  const input = { query: { id: 'org-a' }, body: { planId: 'professional', interval: 'annual' } };
  for (const [metadata, isOurs] of [[{ organizationId: 'org-b' }, false], [{ organizationId: 'org-a', environment: 'preview' }, false], [{}, true]]) {
    setup({ ...monthly, metadata });
    const stripe = getStripe();
    const calls = [];
    const { update } = stripe.subscriptions;
    stripe.subscriptions.update = async (...args) => { calls.push('update'); return update(...args); };
    stripe.customers.retrieve = async id => ({ id, metadata });
    stripe.billingPortal.sessions.create = async () => { calls.push('portal'); return { url: 'https://billing.example' }; };
    const before = structuredClone(store.tables.subscriptions);

    const answers = [await call(changePlan, 'POST', input), await call(platformChangePlan, 'PUT', input), await call(portal, 'POST')];
    assert.deepEqual(answers.map(({ statusCode }) => statusCode), isOurs ? [200, 200, 200] : [409, 409, 409]);
    assert.deepEqual(calls, isOurs ? ['update', 'update', 'portal'] : []);
    if (isOurs) continue;
    for (const { body } of answers) assert.match(body.message ?? body.error, /marked as another organization's.*Nothing was changed/);
    assert.deepEqual(store.tables.subscriptions, before);
  }
});

test('the billing page of a customer that Stripe does not know is a plain sentence, and any other failure stays one', async () => {
  const gone = async () => { throw Object.assign(new Error('secret detail'), { code: 'resource_missing' }); };
  for (const retrieve of [gone, async id => ({ id, deleted: true })]) {
    setup(monthly);
    const stripe = getStripe();
    stripe.customers.retrieve = retrieve;
    stripe.billingPortal.sessions.create = async () => assert.fail('no page is made');
    const { statusCode, body } = await call(portal, 'POST');
    assert.deepEqual([statusCode, body.success], [409, false]);
    assert.match(body.message, /^Stripe doesn't know the customer stored for this organization.*contact support\.$/);
  }
  setup(monthly);
  getStripe().customers.retrieve = async () => { throw new Error('down'); };
  await assert.rejects(call(portal, 'POST'), /down/);
});
