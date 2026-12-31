// Run with: node --test tests/unit/guardedSubscriptionWrites.test.mjs
// Writes to a subscription that start from what was read earlier: when something newer was
// stored in between, the newer state stays. In memory: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { stripeSubscription as subscriptionAtStripe, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { NODE_ENV: 'production', VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'made_up' });
globalThis.fetch = async () => { throw new Error('no network in tests'); };

let store;
useAsSharedClient(() => store);
const { getOrCreateCustomer, getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { getOrgSubscription, clearAllSubscriptionCaches } = await import('../../src/lib/features/subscriptionService.js');
const { handleWebhookEvent } = await import('../../src/lib/stripe/webhookHandlers.js');
const { default: changePlan } = await import('../../src/pages/api/subscriptions/change-plan.js');
const { default: platformChangePlan } = await import('../../src/pages/api/internal/organizations/[id]/change-plan.js');
const { default: reactivate } = await import('../../src/pages/api/internal/organizations/[id]/reactivate-subscription.js');
const { default: statusRoute } = await import('../../src/pages/api/internal/organizations/[id]/status.js');

const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' });
const down = () => Object.assign(new Error('secret detail'), { type: 'StripeConnectionError' });
const stripeSubscription = (overrides) => {
  const subscription = subscriptionAtStripe(overrides);
  subscription.items.data[0].id = 'si_1';
  return subscription;
};
const YESTERDAY = new Date(Date.now() - 86400000);
const plan = (id, planId, stripePriceId) => ({ id, planId, name: planId, stripePriceId, isActive: true, isPublic: true, features: [], resourceLimits: {} });

function setup({ row = {}, stripe = {} } = {}) {
  store = createSchemaDb({
    organizations: [{ id: 'org-1', title: 'Company a', status: null }],
    subscription_plans: [plan(1, 'essential', 'price_ess'), plan(2, 'professional', 'price_pro'), plan(3, 'enterprise', 'price_ent')],
    subscriptions: [subscriptionRow({ updatedAt: new Date(0), ...row })],
    subscription_history: []
  });
  clearAllSubscriptionCaches();
  const client = getStripe();
  client.subscriptions.retrieve = async id => {
    if (stripe[id] instanceof Error) throw stripe[id];
    if (!stripe[id]) throw missing();
    return structuredClone(stripe[id]);
  };
  client.subscriptions.list = async () => ({ data: [] });
  client.subscriptions.update = async (id, { items: [{ price }] }) => {
    stripe[id].items.data[0].price = { id: price, product: 'prod' };
    return structuredClone(stripe[id]);
  };
  client.customers.search = async () => ({ data: [] });
  return stripe;
}
const row = () => store.tables.subscriptions[0];
const history = () => store.tables.subscription_history;

/** Something else writes the row right before the next write that was prepared from an earlier read */
function meanwhile(data) {
  const { $transaction } = store.db;
  store.db.$transaction = async work => {
    store.db.$transaction = $transaction;
    await store.db.subscriptions.update({ where: { id: 1 }, data });
    return $transaction(work);
  };
}

async function quietly(run) {
  const { error } = console;
  const lines = [];
  console.error = (...parts) => lines.push(JSON.stringify(parts));
  try { return Object.assign(await run(), { lines: lines.join() }); } finally { console.error = error; }
}
async function call(route, method, req) {
  const res = makeRes();
  return quietly(async () => {
    await route[method]({ method, url: '/', headers: {}, cookies: {}, query: { id: 'org-1' }, body: {}, orgContext: { organizationId: 'org-1', userId: 'user-1' }, platformAdmin: { userId: 'owner-1' }, user: { id: 'owner-1' }, ...req }, res);
    return { status: res.statusCode, body: res.body };
  });
}
const load = () => quietly(async () => ({ found: await getOrgSubscription('org-1') }));

// ── The check on page load ──

test('an id Stripe does not know is cleared, unless a new subscription was stored meanwhile', async () => {
  setup();
  await load();
  assert.deepEqual([row().stripeSubscriptionId, history().length], [null, 1]);

  setup();
  meanwhile({ stripeSubscriptionId: 'sub_new' });
  const { found } = await load();
  assert.deepEqual([row().stripeSubscriptionId, found.stripeSubscriptionId, history().length], ['sub_new', 'sub_new', 0]);
});

test('a trial without a card that ended becomes Essential, unless a payment was stored meanwhile', async () => {
  const trial = { status: 'trialing', trialEnd: YESTERDAY, stripeSubscriptionId: null, stripeCustomerId: null };
  setup({ row: trial });
  const { found: ended } = await load();
  assert.deepEqual([ended.planId, ended.status, history()[0].eventType, history()[0].toPlanId], ['essential', 'active', 'trial_ended', 'essential']);

  setup({ row: trial, stripe: { sub_new: stripeSubscription({ id: 'sub_new' }) } });
  meanwhile({ status: 'active', stripeSubscriptionId: 'sub_new', stripeCustomerId: 'cus_1' });
  const { found } = await load();
  assert.deepEqual([found.planId, found.status, found.stripeSubscriptionId], ['professional', 'active', 'sub_new']);
  assert.equal(history().filter(entry => entry.eventType === 'trial_ended').length, 0);
});

test('a trial at Stripe that ended counts as active while Stripe is silent, unless something newer was stored', async () => {
  const trial = { status: 'trialing', trialEnd: YESTERDAY };
  setup({ row: trial, stripe: { sub_x: down() } });
  assert.equal((await load()).found.status, 'active');
  assert.equal(history()[0].eventType, 'trial_ended');

  for (const status of ['past_due', 'canceled', 'suspended']) {
    setup({ row: trial, stripe: { sub_x: down() } });
    meanwhile({ status });
    assert.equal((await load()).found.status, status);
    assert.equal(history().length, 0);
  }
});

test('two page loads at the same moment write one entry', async () => {
  setup({ row: { status: 'trialing', trialEnd: YESTERDAY, stripeSubscriptionId: null, stripeCustomerId: null } });
  await Promise.all([load(), load(), load()]);
  assert.equal(history().length, 1);
});

// ── Plan changes ──

for (const [name, change, who] of [
  ['the customer\'s', body => call(changePlan, 'POST', { body }), ['user-1', 'admin', 'User']],
  ['the platform owner\'s', body => call(platformChangePlan, 'PUT', { body }), ['owner-1', 'owner', 'Platform owner']]
]) {
  test(`${name} plan change stores what Stripe has, with who did it`, async () => {
    setup({ stripe: { sub_x: stripeSubscription() } });
    const { status, body } = await change({ planId: 'enterprise', interval: 'monthly' });
    assert.deepEqual([status, body.success, body.stored, body.subscription.status], [200, true, true, 'active']);
    assert.deepEqual([row().planId, row().stripePriceId], ['enterprise', 'price_ent']);
    const [entry] = history();
    assert.deepEqual([history().length, entry.eventType, entry.fromPlanId, entry.toPlanId, entry.changedBy, entry.changedByRole, entry.reason],
      [1, 'upgraded', 'professional', 'enterprise', who[0], who[1], `${who[2]} upgraded to enterprise (monthly)`]);
    assert.deepEqual([entry.metadata.newPriceId, entry.metadata.interval], ['price_ent', 'monthly']);
  });

  test(`${name} plan change does not lift a suspension`, async () => {
    setup({ row: { status: 'suspended' }, stripe: { sub_x: stripeSubscription() } });
    const { body } = await change({ planId: 'essential', interval: 'monthly' });
    assert.deepEqual([row().planId, row().status, body.subscription.status], ['essential', 'suspended', 'suspended']);
    assert.deepEqual([history()[0].eventType, history()[0].fromStatus, history()[0].toStatus], ['downgraded', 'suspended', 'suspended']);
  });

  test(`${name} plan change looks again when the row changed meanwhile, and is in the history when an event was first`, async () => {
    setup({ stripe: { sub_x: stripeSubscription() } });
    meanwhile({ status: 'suspended' });
    await change({ planId: 'enterprise', interval: 'monthly' });
    assert.deepEqual([row().planId, row().status, history().length], ['enterprise', 'suspended', 1]);

    setup({ stripe: { sub_x: stripeSubscription() } });
    const { update } = getStripe().subscriptions;
    getStripe().subscriptions.update = async (...args) => {
      const answer = await update(...args);
      await handleWebhookEvent({ id: 'evt_1', type: 'customer.subscription.updated', data: { object: { id: 'sub_x' } } });
      return answer;
    };
    await change({ planId: 'enterprise', interval: 'monthly' });
    assert.deepEqual(history().map(entry => [entry.eventType, entry.changedBy, entry.fromPlanId, entry.toPlanId]),
      [['plan_changed', 'stripe_webhook', 'professional', 'enterprise'], ['upgraded', who[0], 'professional', 'enterprise']]);
  });

  test(`${name} plan change that Stripe made is not answered as failed when it could not be stored`, async () => {
    setup({ stripe: { sub_x: stripeSubscription() } });
    store.db.$transaction = async () => { throw new Error('secret detail'); };
    const { status, body, lines } = await change({ planId: 'enterprise', interval: 'monthly' });
    assert.deepEqual([status, body.success, body.stored], [200, true, false]);
    assert.match(lines, /Plan changed at Stripe but not stored/);
    assert.doesNotMatch(lines + JSON.stringify(body), /secret detail/);
  });

  test(`${name} plan change that Stripe does not confirm is not answered as stored`, async () => {
    setup({ stripe: { sub_x: stripeSubscription() } });
    const { update } = getStripe().subscriptions;
    getStripe().subscriptions.update = async (...args) => {
      const answer = await update(...args);
      getStripe().subscriptions.retrieve = async () => { throw missing(); };
      return answer;
    };
    const { body } = await change({ planId: 'enterprise', interval: 'monthly' });
    assert.deepEqual([body.success, body.stored, row().planId], [true, false, 'professional']);
  });
}

// ── The platform owner's reactivation ──

test('a reactivation is refused when the subscription changed meanwhile', async () => {
  setup({ row: { status: 'canceled', stripeSubscriptionId: null } });
  assert.equal((await call(reactivate, 'PUT')).status, 200);
  assert.deepEqual([row().status, history()[0].eventType, history()[0].changedBy], ['active', 'reactivated', 'owner-1']);

  setup({ row: { status: 'canceled', stripeSubscriptionId: null } });
  meanwhile({ status: 'past_due', stripeSubscriptionId: 'sub_new' });
  const { status, body } = await call(reactivate, 'PUT');
  assert.equal(status, 409);
  assert.match(body.error, /changed in the meantime, so nothing was done/);
  assert.deepEqual([row().status, history().length], ['past_due', 0]);
});

// ── The customer of a checkout ──

test('two clicks at once end with one stored customer, and both use it', async () => {
  setup({ row: { stripeCustomerId: null, stripeSubscriptionId: null } });
  store.tables.user = [];
  let made = 0;
  getStripe().customers.create = async () => ({ id: `cus_new_${(made += 1)}` });
  getStripe().customers.retrieve = async id => ({ id });
  const used = await Promise.all([getOrCreateCustomer('org-1'), getOrCreateCustomer('org-1')]);
  assert.deepEqual(new Set(used.map(({ id }) => id)), new Set([row().stripeCustomerId]));
});

// ── Payment pages that are open when an organization is deactivated ──

const page = (id, organizationId = 'org-1') => ({ id, metadata: { organizationId } });
function pages(open, { refuses = [], listFails } = {}) {
  const closed = [];
  const { sessions } = getStripe().checkout;
  sessions.list = async ({ customer, status }) => {
    if (listFails) throw down();
    assert.equal(status, 'open');
    return { data: open[customer] ?? [] };
  };
  sessions.expire = async id => {
    assert.equal(store.tables.organizations[0].status, 'inactive');
    if (refuses.includes(id)) throw new Error('secret detail');
    closed.push(id);
  };
  return closed;
}
const deactivate = (more = {}) => call(statusRoute, 'PUT', { body: { isActive: false, ...more } });

test('a deactivation closes every open payment page of the organization, and no other', async () => {
  setup({ row: { status: 'canceled', stripeSubscriptionId: null } });
  getStripe().customers.search = async () => ({ data: [{ id: 'cus_2', metadata: { organizationId: 'org-1' } }] });
  const closed = pages({ cus_1: [page('cs_1'), page('cs_other', 'org-2'), { id: 'cs_unnamed', metadata: {} }], cus_2: [page('cs_2')] });
  assert.equal((await deactivate()).status, 200);
  assert.deepEqual(closed, ['cs_1', 'cs_2']);
});

test('a payment page that cannot be closed does not stop the deactivation', async () => {
  for (const options of [{ refuses: ['cs_1'] }, { listFails: true }]) {
    setup({ stripe: { sub_x: stripeSubscription() } });
    getStripe().subscriptions.cancel = async () => { getStripe().subscriptions.retrieve = async () => stripeSubscription({ status: 'canceled' }); };
    const closed = pages({ cus_1: [page('cs_1'), page('cs_3')] }, options);
    const { status, body, lines } = await deactivate();
    assert.deepEqual([status, body.subscriptionCanceled, store.tables.organizations[0].status, row().stripeSubscriptionId], [200, true, 'inactive', null]);
    assert.deepEqual(closed, options.listFails ? [] : ['cs_3']);
    assert.match(lines, options.listFails ? /Closing the payment pages of a deactivated organization failed/ : /Some payment pages of a deactivated organization were not closed:",1/);
    assert.doesNotMatch(lines, /secret detail/);
    assert.match(body.warning, /^Some of its open payment pages could not be closed/);
    assert.equal(store.tables.organizations[0].info.deactivationFinishedAt, null);
  }
});

test('the answer comes once the payment pages are closed', async () => {
  setup({ row: { status: 'canceled', stripeSubscriptionId: null } });
  const closed = pages({ cus_1: [page('cs_1')] });
  const { expire } = getStripe().checkout.sessions;
  getStripe().checkout.sessions.expire = async id => { await new Promise(resolve => setTimeout(resolve, 50)); return expire(id); };
  const { body } = await deactivate();
  assert.deepEqual([closed, body.warning], [['cs_1'], undefined]);
  assert.ok(store.tables.organizations[0].info.deactivationFinishedAt);
});

test('all calls to Stripe share eight seconds; what is left is for "Finish the deactivation"', async t => {
  setup({ stripe: { sub_x: stripeSubscription() } });
  store.tables.user = [{ id: 'u1', isActive: true }];
  store.tables.organization_memberships = [{ id: 1, organizationId: 'org-1', userId: 'u1' }];
  const start = Date.now();
  let spent = 0;
  const limits = [];
  t.mock.method(Date, 'now', () => start + spent);
  const slow = async (...given) => {
    const { timeout } = given.at(-1);
    limits.push(timeout);
    spent += timeout;
    throw down();
  };
  const client = getStripe();
  Object.assign(client.customers, { search: slow });
  Object.assign(client.subscriptions, { cancel: slow, retrieve: slow });
  Object.assign(client.checkout.sessions, { list: slow, expire: slow });
  const { status, body } = await deactivate();
  assert.deepEqual([status, spent, body.affectedUsers], [200, 8000, 1]);
  // Without time left there is no call at all: a limit of 0 would mean none
  assert.deepEqual(limits, [5000, 3000]);
  assert.match(body.warning, /could not be ended at Stripe.*payment pages could not be closed/);
  const [organization] = store.tables.organizations;
  assert.deepEqual([organization.status, organization.info.deactivationFinishedAt, row().stripeSubscriptionId], ['inactive', null, 'sub_x']);
});

// ── "Finish the deactivation" ──

test('finishing never deactivates an organization that is active again', async () => {
  setup({ stripe: { sub_x: stripeSubscription() } });
  store.tables.user = [{ id: 'u1', isActive: true }];
  store.tables.organization_memberships = [{ id: 1, organizationId: 'org-1', userId: 'u1' }];
  Object.assign(store.tables.organizations[0], { status: 'active', info: { reactivatedAt: 'then' } });
  getStripe().subscriptions.cancel = async () => assert.fail('nothing is ended');
  pages({ cus_1: [page('cs_1')] }, { refuses: ['cs_1'] });
  const before = structuredClone(store.tables);
  const { status, body } = await deactivate({ finish: true });
  assert.deepEqual([status, body.error], [409, 'This organization is active again, so there is no deactivation to finish. Nothing was changed.']);
  assert.deepEqual(store.tables, before);
});

test('what others store while a deactivation runs stays', async () => {
  for (const reactivated of [false, true]) {
    setup({ row: { status: 'canceled', stripeSubscriptionId: null } });
    store.tables.user = [{ id: 'u1', isActive: true }];
    store.tables.organization_memberships = [{ id: 1, organizationId: 'org-1', userId: 'u1' }];
    pages({});
    const { updateMany } = store.db.user;
    const meanwhile = () => {
      const [organization] = store.tables.organizations;
      organization.info = { ...organization.info, contactEmail: 'new' };
      if (reactivated) Object.assign(organization, { status: 'active', info: { ...organization.info, reactivatedAt: 'now' } });
    };
    store.db.user.updateMany = async args => { meanwhile(); return updateMany(args); };
    const { status, body } = await deactivate({ finish: false });
    const [organization] = store.tables.organizations;
    assert.deepEqual([status, organization.status, organization.info.contactEmail], [200, reactivated ? 'active' : 'inactive', 'new']);
    assert.deepEqual([store.tables.user[0].isActive, organization.info.reactivatedAt], reactivated ? [true, 'now'] : [false, undefined]);
    assert.equal(Boolean(organization.info.deactivationFinishedAt), !reactivated);
    assert.deepEqual(body.warning, reactivated ? 'It was reactivated in the meantime. Look at its status, its people and its subscription.' : undefined);
  }
});
