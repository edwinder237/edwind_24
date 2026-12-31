// Run with: node --test tests/unit/stripeCustomer.test.mjs
// Which Stripe customer a checkout uses, and when no checkout is made: an in-memory database and a stand-in for Stripe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.NODE_ENV = 'production';
process.env.VERCEL_ENV = 'production';
process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
globalThis.fetch = async () => { throw new Error('no network in tests'); };

let store;
useAsSharedClient(() => store);
const { createCheckoutSession, getOrCreateCustomer, getStripe } = await import('../../src/lib/stripe/stripeService.js');

const customer = (id, created, extra = {}) => ({ id, created, metadata: { organizationId: 'org-a' }, ...extra });

function setup({ stored, found = [], live = {}, searchFails = false } = {}) {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'A' }],
    subscription_plans: [{ id: 1, planId: 'essential', name: 'E' }],
    subscriptions: stored === undefined ? [] : [{ id: 1, organizationId: 'org-a', planId: 'essential', status: 'active', stripeCustomerId: stored }]
  });
  const made = [];
  const stripe = getStripe();
  stripe.customers.retrieve = async id => (id === 'cus_deleted' ? { id, deleted: true } : { id, ...(id === 'cus_preview' && { metadata: { environment: 'preview' } }), ...(id === 'cus_theirs' && { metadata: { organizationId: 'org-b', environment: 'production' } }) });
  stripe.customers.search = async () => {
    if (searchFails) throw Object.assign(new Error('down'), { type: 'StripeConnectionError' });
    return { data: found };
  };
  stripe.customers.create = async data => { made.push(data); return { id: 'cus_new' }; };
  stripe.subscriptions.list = async ({ customer: id }) => ({ data: (live[id] || []).map(status => ({ status })) });
  return made;
}
async function inEnvironment(name, run) {
  const { VERCEL_ENV, NODE_ENV } = process.env;
  process.env.VERCEL_ENV = name;
  if (name === 'local') process.env.NODE_ENV = 'development';
  try { return await run(); } finally { Object.assign(process.env, { VERCEL_ENV, NODE_ENV }); }
}
async function chosen() {
  const original = console.error;
  console.error = () => {};
  try { return (await getOrCreateCustomer('org-a')).id; } finally { console.error = original; }
}
const storedCustomer = async () => (await store.db.subscriptions.findUnique({ where: { organizationId: 'org-a' } })).stripeCustomerId;

test('the stored customer comes first', async () => {
  const made = setup({ stored: 'cus_stored', found: [customer('cus_1', 1)] });
  assert.equal(await chosen(), 'cus_stored');
  assert.equal(made.length, 0);
});

test('a customer made at an earlier attempt is used again, and stored when there is a row', async () => {
  for (const stored of [undefined, null, 'cus_deleted']) {
    const made = setup({ stored, found: [customer('cus_1', 1)] });
    assert.equal(await chosen(), 'cus_1');
    assert.equal(made.length, 0);
    if (stored !== undefined) assert.equal(await storedCustomer(), 'cus_1');
  }
});

test('of several, the one with a live subscription is used, else the newest', async () => {
  const found = [customer('cus_1', 1), customer('cus_3', 3), customer('cus_2', 2)];
  setup({ found, live: { cus_1: ['past_due'], cus_3: ['canceled'] } });
  assert.equal(await chosen(), 'cus_1');
  setup({ found });
  assert.equal(await chosen(), 'cus_3');
});

test('a deleted customer, or one of another organization, is never used', async () => {
  const made = setup({ found: [customer('cus_1', 1, { deleted: true }), customer('cus_2', 2, { metadata: { organizationId: 'org-b' } }), customer('cus_3', 3, { metadata: {} })] });
  assert.equal(await chosen(), 'cus_new');
  assert.equal(made.length, 1);
  assert.equal(made[0].metadata.organizationId, 'org-a');
});

test('when Stripe cannot search, a payment is not blocked', async () => {
  const made = setup({ searchFails: true });
  assert.equal(await chosen(), 'cus_new');
  assert.equal(made.length, 1);
});

const ROUTE = { method: 'POST', cookies: {}, query: {}, body: { planId: 'essential', interval: 'monthly' }, orgContext: { organizationId: 'org-a', userId: 'u1' } };

function checkoutSetup({ stored, found = [], subscriptions = {}, searchFails, listFails } = {}) {
  const made = setup({ stored, found, searchFails });
  const sessions = [];
  const stripe = getStripe();
  stripe.subscriptions.list = async ({ customer: id }) => {
    if (listFails) throw Object.assign(new Error('secret detail'), { type: 'StripeConnectionError' });
    if (id === 'cus_deleted') throw Object.assign(new Error('none'), { code: 'resource_missing' });
    return { data: (subscriptions[id] || []).map(subscription => ({ customer: id, ...subscription })) };
  };
  stripe.checkout.sessions.create = async config => { sessions.push(config); return { id: 'cs_1', url: 'https://pay.example' }; };
  return { made, sessions };
}
async function start() {
  const original = console.error;
  console.error = () => {};
  try { return await createCheckoutSession({ organizationId: 'org-a', priceId: 'price', successUrl: 's', cancelUrl: 'c' }); } finally { console.error = original; }
}
const own = status => ({ status, metadata: { organizationId: 'org-a' } });

test('a live subscription that names the organization stops the checkout, with and without a stored row', async () => {
  const cases = [
    { found: [customer('cus_1', 1)], subscriptions: { cus_1: [own('active')] } },
    { found: [customer('cus_1', 1), customer('cus_2', 2)], subscriptions: { cus_1: [own('trialing')], cus_2: [own('canceled')] } },
    { stored: 'cus_stored', subscriptions: { cus_stored: [own('past_due')] } },
    { stored: 'cus_stored', subscriptions: { cus_stored: [{ status: 'active', metadata: {} }] } },
    { stored: 'cus_stored', found: [customer('cus_1', 1)], subscriptions: { cus_1: [own('active')] } }
  ];
  for (const options of cases) {
    const { made, sessions } = checkoutSetup(options);
    await assert.rejects(start(), { statusCode: 409, code: 'SUBSCRIPTION_LIVE', message: /no new payment was started.*Subscription & Billing.*Sync from Stripe/ });
    assert.deepEqual([made.length, sessions.length], [0, 0]);
  }
});

test('an ended subscription, or one of another organization, does not stop it', async () => {
  const cases = [
    {},
    { stored: 'cus_deleted' },
    { found: [customer('cus_1', 1)], subscriptions: { cus_1: [own('canceled'), own('incomplete_expired')] } },
    { stored: 'cus_stored', subscriptions: { cus_stored: [{ status: 'active', metadata: { organizationId: 'org-b' } }] } },
    { found: [customer('cus_1', 1)], subscriptions: { cus_1: [{ status: 'active', metadata: {} }] } }
  ];
  for (const options of cases) {
    const { sessions } = checkoutSetup(options);
    assert.equal((await start()).id, 'cs_1');
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].subscription_data.metadata.organizationId, 'org-a');
  }
});

test('when Stripe cannot answer there is no checkout, and the answer says to try again without details', async () => {
  for (const options of [{ searchFails: true }, { stored: 'cus_stored', searchFails: true }, { stored: 'cus_stored', listFails: true }]) {
    const { made, sessions } = checkoutSetup(options);
    await assert.rejects(start(), error => {
      assert.deepEqual([error.statusCode, error.code], [503, 'CHECKOUT_UNAVAILABLE']);
      assert.match(error.message, /nothing was charged.*try again in a few minutes/);
      assert.doesNotMatch(error.message, /secret|down/);
      return true;
    });
    assert.deepEqual([made.length, sessions.length], [0, 0]);
  }
});

test('the checkout route passes both answers on to the screen', async () => {
  const route = (await import('../../src/pages/api/subscriptions/checkout.js')).default;
  for (const [options, status, code] of [
    [{ found: [customer('cus_1', 1)], subscriptions: { cus_1: [own('active')] } }, 409, 'SUBSCRIPTION_LIVE'],
    [{ searchFails: true }, 503, 'CHECKOUT_UNAVAILABLE']
  ]) {
    checkoutSetup(options);
    await store.db.subscription_plans.update({ where: { id: 1 }, data: { stripePriceId: 'price' } });
    const original = console.error;
    console.error = () => {};
    try {
      await assert.rejects(route.POST({ ...ROUTE }, {}), error => {
        assert.equal(error.statusCode, status);
        assert.equal(error.toJSON().code, code);
        assert.equal(error.toJSON().error, error.message);
        return true;
      });
    } finally {
      console.error = original;
    }
  }
});

const tagged = (id, environment) => customer(id, 1, { metadata: { organizationId: 'org-a', environment } });

test('a customer is used again only in the environment that made it; one without a tag is production\'s', async () => {
  for (const [environment, found, expected] of [
    ['production', customer('cus_old', 1), 'cus_old'],
    ['production', tagged('cus_p', 'production'), 'cus_p'],
    ['production', tagged('cus_v', 'preview'), 'cus_new'],
    ['preview', customer('cus_old', 1), 'cus_new'],
    ['preview', tagged('cus_p', 'production'), 'cus_new'],
    ['preview', tagged('cus_v', 'preview'), 'cus_v'],
    ['local', customer('cus_old', 1), 'cus_new'],
    ['local', tagged('cus_l', 'local'), 'cus_l']
  ]) {
    const made = setup({ found: [found] });
    assert.equal(await inEnvironment(environment, chosen), expected, `${environment}, ${found.id}`);
    if (expected === 'cus_new') assert.deepEqual(made[0].metadata, { source: 'edwind', organizationId: 'org-a', environment });
  }
});

test('a stored customer marked as somebody else\'s is not paid on: a checkout gets one of its own, and stores it', async () => {
  setup({ stored: 'cus_stored' });
  assert.equal(await inEnvironment('preview', chosen), 'cus_new');
  setup({ stored: 'cus_preview' });
  assert.equal(await chosen(), 'cus_new');
  // Another organization's, in the very same environment
  const { made, sessions } = checkoutSetup({ stored: 'cus_theirs' });
  await start();
  assert.deepEqual([made.length, made[0].metadata.organizationId, sessions[0].customer, await storedCustomer()], [1, 'org-a', 'cus_new', 'cus_new']);
  // The one made for this organization at an earlier attempt comes before a new one
  const again = checkoutSetup({ stored: 'cus_theirs', found: [customer('cus_1', 1)] });
  await start();
  assert.deepEqual([again.made.length, again.sessions[0].customer, await storedCustomer()], [0, 'cus_1', 'cus_1']);
});

test('what a checkout makes carries its environment, and only a live subscription from here stops it', async () => {
  const { sessions } = checkoutSetup();
  await start();
  assert.deepEqual(sessions[0].metadata, { interval: 'monthly', organizationId: 'org-a', environment: 'production' });
  assert.deepEqual(sessions[0].subscription_data.metadata, sessions[0].metadata);

  const elsewhere = { status: 'active', metadata: { organizationId: 'org-a', environment: 'preview' } };
  checkoutSetup({ stored: 'cus_stored', subscriptions: { cus_stored: [elsewhere] } });
  assert.equal((await start()).id, 'cs_1');
  checkoutSetup({ stored: 'cus_stored', subscriptions: { cus_stored: [elsewhere] } });
  await assert.rejects(inEnvironment('preview', start), { code: 'SUBSCRIPTION_LIVE' });
});

test('every read before a checkout has the 5 second limit', async () => {
  checkoutSetup({ found: [customer('cus_1', 1), customer('cus_2', 2)] });
  const stripe = getStripe();
  const limits = [];
  for (const [api, name] of [[stripe.customers, 'search'], [stripe.subscriptions, 'list']]) {
    const real = api[name];
    api[name] = (params, options) => { limits.push(options?.timeout); return real(params, options); };
  }
  await start();
  assert.ok(limits.length >= 3);
  assert.ok(limits.every(limit => limit === 5000));
});

test('without the host\'s value production still finds its customer and its live subscription', async () => {
  for (const value of ['', 'something else']) {
    setup({ stored: 'cus_stored' });
    assert.equal(await inEnvironment(value, chosen), 'cus_stored');
    const { sessions } = checkoutSetup({ found: [customer('cus_1', 1)], subscriptions: { cus_1: [own('active')] } });
    await assert.rejects(inEnvironment(value, start), { code: 'SUBSCRIPTION_LIVE' });
    assert.equal(sessions.length, 0);
    const made = setup();
    await inEnvironment(value, chosen);
    assert.equal(made[0].metadata.environment, 'production');
  }
});
