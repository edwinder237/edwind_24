// Run with: node --test tests/unit/deactivatedOrganization.test.mjs
// What a deactivation by the platform owner does to the subscription, and how a stored
// subscription that ended makes room for a new one. In memory: no network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { makeRes } from '../helpers/stubDb.mjs';
import { createOrganizationSync } from '../../src/lib/stripe/organizationSync.js';
import { createWebhookProcessor } from '../../src/lib/stripe/webhookProcessor.js';
import { createFakeDb, stripeSubscription, subscriptionRow } from './helpers/fakeSubscriptionDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { NODE_ENV: 'production', VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'made_up' });
globalThis.fetch = async () => { throw new Error('no network in tests'); };

let store;
useAsSharedClient(() => store);
const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
const { default: checkout } = await import('../../src/pages/api/subscriptions/checkout.js');
const { default: statusRoute } = await import('../../src/pages/api/internal/organizations/[id]/status.js');

const { leftToDeactivate, stripeWarning } = await import('../../src/lib/organization/deactivationState.js');

const missing = () => Object.assign(new Error('No such object'), { code: 'resource_missing' });
const down = () => Object.assign(new Error('secret detail'), { type: 'StripeConnectionError' });
const ended = id => stripeSubscription({ id, status: 'canceled', canceled_at: 1767225600 });
const OWNER = { changedBy: 'owner-1', changedByRole: 'owner' };
const PAID = { type: 'checkout.session.completed', changedBy: 'checkout_return', changedByRole: 'system' };
const BUTTON = { type: 'sync', changedBy: 'user-1', changedByRole: 'admin' };

function setup({ rows = [subscriptionRow({ status: 'canceled', stripeSubscriptionId: 'sub_old' })], stripe = {}, organizations = {}, cancelFails, history, customers = ['cus_1'], pages = [], schedules = [], mark = { organizationId: 'org-1' }, closeFails, deleteFails, customerFails } = {}) {
  const { db, state } = createFakeDb({ rows, organizations, history });
  const errors = [];
  const canceled = [];
  const closed = [];
  const deleted = [];
  const unscheduled = [];
  const read = id => {
    if (stripe[id] instanceof Error) throw stripe[id];
    if (!stripe[id]) throw missing();
    return structuredClone(stripe[id]);
  };
  const processor = createWebhookProcessor({
    db,
    fetchSubscription: async id => read(id),
    getPlanFromPriceId: async () => ({ planId: 'professional' }),
    now: () => new Date('2026-06-01T00:00:00Z'),
    log: { error: (...parts) => errors.push(parts) }
  });
  const sync = createOrganizationSync({
    db,
    processor,
    listSubscriptions: async customer => deleted.includes(customer) ? assert.fail('a deleted customer is not asked') : Object.values(stripe).filter(s => s.customer === customer && s.status !== 'canceled'),
    findCustomerIds: async () => customers.filter(id => !deleted.includes(id)),
    fetchSubscription: async id => read(id),
    cancelSubscription: async id => {
      if (cancelFails) throw cancelFails;
      if (read(id).status === 'canceled') throw new Error('already ended');
      canceled.push(id);
      stripe[id].status = 'canceled';
    },
    fetchCustomer: async id => {
      if (customerFails) throw customerFails;
      if (deleted.includes(id)) return { id, deleted: true };
      if (!customers.includes(id)) throw missing();
      return { id, metadata: mark };
    },
    schedulesToStart: {
      list: async customer => schedules.filter(one => one.customer === customer && !unscheduled.includes(one.id)),
      cancel: async id => {
        if (cancelFails) throw cancelFails;
        unscheduled.push(id);
      }
    },
    deleteCustomer: async id => {
      if (deleteFails) throw deleteFails;
      if (deleted.includes(id)) throw missing();
      deleted.push(id);
    },
    paymentPages: {
      listOpen: async customer => {
        if (deleted.includes(customer)) throw missing();
        return pages.filter(page => page.customer === customer && !closed.includes(page.id));
      },
      close: async id => {
        if (closeFails) throw closeFails;
        closed.push(id);
      }
    }
  });
  const webhook = (type, object) => processor.processEvent({ id: 'evt_1', type, data: { object } });
  const paid = (id = 'sub_new') => webhook('checkout.session.completed', { subscription: id, metadata: { organizationId: 'org-1' } });
  return { ...sync, db, state, stripe, errors, canceled, closed, deleted, unscheduled, webhook, paid, row: () => state.rows[0] };
}

// ── A stored subscription that ended makes room ──

test('a new subscription is attached by the webhook once Stripe says the stored one ended', async () => {
  const s = setup({ stripe: { sub_old: ended('sub_old'), sub_new: stripeSubscription({ id: 'sub_new' }) } });
  assert.equal((await s.paid()).outcome, 'updated');
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['active', 'sub_new']);
  assert.deepEqual(s.state.history.map(entry => entry.metadata.previousSubscriptionId), ['sub_old', undefined]);
  // The same event again, and an old event of the ended one, change nothing
  await s.paid();
  await s.webhook('customer.subscription.updated', { id: 'sub_old' });
  await s.webhook('customer.subscription.deleted', { id: 'sub_old' });
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId, s.state.history.length], ['active', 'sub_new', 2]);
});

test('while the stored one is not over, it stays', async () => {
  for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']) {
    const s = setup({ stripe: { sub_old: stripeSubscription({ id: 'sub_old', status }), sub_new: stripeSubscription({ id: 'sub_new' }) } });
    assert.deepEqual(await s.paid(), { outcome: 'ignored', reason: 'row_holds_another_subscription' }, status);
    assert.equal(s.row().stripeSubscriptionId, 'sub_old', status);
  }
});

test('when Stripe does not know the stored one, times out or refuses, nothing is cleared and the event fails', async () => {
  for (const [answer, reason] of [[undefined, 'held_subscription_unknown'], [down(), 'stripe_request_failed'], [Object.assign(new Error('no'), { type: 'StripeAuthenticationError' }), 'stripe_request_failed']]) {
    const s = setup({ stripe: { sub_new: stripeSubscription({ id: 'sub_new' }), ...(answer && { sub_old: answer }) } });
    await assert.rejects(s.paid(), { name: 'RetryableWebhookError', reason });
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId, s.state.history.length], ['canceled', 'sub_old', 0]);
  }
});

test('a subscription of another organization or customer makes no room, and the stored one is not even looked at', async () => {
  for (const [other, reason] of [
    [{ customer: 'cus_2' }, 'customer_mismatch'],
    [{ metadata: { organizationId: 'org-2' } }, 'no_matching_row'],
    [{ status: 'canceled' }, 'subscription_not_live']
  ]) {
    const s = setup({ stripe: { sub_old: down(), sub_new: stripeSubscription({ id: 'sub_new', ...other }) } });
    assert.deepEqual(await s.paid(), { outcome: 'ignored', reason });
    assert.equal(s.row().stripeSubscriptionId, 'sub_old');
  }
});

// ── Deactivated by the platform owner ──

test('nothing is attached to a deactivated organization, whoever asks', async () => {
  for (const stored of ['sub_old', null]) {
    const s = setup({
      rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: stored })],
      stripe: { sub_old: ended('sub_old'), sub_new: stripeSubscription({ id: 'sub_new' }) },
      organizations: { 'org-1': 'inactive' }
    });
    assert.equal((await s.paid()).reason, 'organization_deactivated');
    await s.webhook('customer.subscription.updated', { id: 'sub_new' });
    await s.webhook('invoice.paid', { subscription: 'sub_new' });
    assert.deepEqual(await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_new', caller: PAID }), { attached: false, reason: 'organization_deactivated' });
    await s.syncOrganization('org-1', BUTTON);
    await s.syncOrganization('org-1', BUTTON, { everyCustomer: true });
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['canceled', null]);

    // Logged each time, with ids only, and once in the history that the owner console shows
    assert.ok(s.errors.length >= 5);
    assert.deepEqual(s.errors[0][1], { organizationId: 'org-1', subscriptionId: 'sub_new' });
    const notes = s.state.history.filter(entry => entry.eventType === 'paid_while_deactivated');
    assert.deepEqual(notes.map(entry => [entry.toStatus, entry.metadata.stripeSubscriptionId]), [['canceled', 'sub_new']]);

    // Reactivated: the check on page load attaches it
    delete s.state.organizations['org-1'];
    await s.syncOrganization('org-1', { type: 'page_load_check' });
    assert.deepEqual([s.row().status, s.row().stripeSubscriptionId], ['active', 'sub_new']);
  }
});

test('a deactivated organization gets no first row and no takeover either', async () => {
  const none = setup({ rows: [], stripe: { sub_new: stripeSubscription({ id: 'sub_new' }) }, organizations: { 'org-1': 'inactive' } });
  assert.equal((await none.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_new', caller: PAID })).reason, 'organization_deactivated');
  await none.syncOrganization('org-1', BUTTON, { everyCustomer: true });
  assert.deepEqual([none.state.rows.length, none.errors.length], [0, 2]);

  const other = setup({ rows: [subscriptionRow({ status: 'canceled', stripeSubscriptionId: null, stripeCustomerId: 'cus_0' })], stripe: { sub_new: stripeSubscription({ id: 'sub_new' }) }, organizations: { 'org-1': 'inactive' } });
  await other.syncOrganization('org-1', BUTTON, { everyCustomer: true });
  assert.deepEqual([other.row().stripeSubscriptionId, other.row().stripeCustomerId], [null, 'cus_0']);
});

test('a deactivation at the very moment of attaching wins', async () => {
  for (const rows of [[subscriptionRow({ status: 'canceled', stripeSubscriptionId: null })], []]) {
    const s = setup({ rows, stripe: { sub_new: stripeSubscription({ id: 'sub_new' }) } });
    const { $transaction } = s.db;
    s.db.$transaction = work => { s.state.organizations['org-1'] = 'inactive'; return $transaction(work); };
    assert.equal((await s.attachFromCheckout({ organizationId: 'org-1', subscriptionId: 'sub_new', caller: PAID })).attached, false);
    assert.equal(s.row()?.stripeSubscriptionId ?? null, null);
  }
});

test('a deactivation ends the subscription at Stripe and clears it here, with who did it', async () => {
  const s = setup({ rows: [subscriptionRow()], stripe: { sub_x: stripeSubscription() }, organizations: { 'org-1': 'inactive' } });
  assert.deepEqual(await s.endForDeactivation('org-1', OWNER), { canceled: true, left: null });
  assert.deepEqual([s.canceled, s.row().status, s.row().stripeSubscriptionId], [['sub_x'], 'canceled', null]);
  const [entry] = s.state.history;
  assert.deepEqual([entry.eventType, entry.reason, entry.changedBy, entry.changedByRole, entry.metadata.previousSubscriptionId],
    ['canceled', 'Organization deactivated by platform owner', 'owner-1', 'owner', 'sub_x']);
  // Nothing left to end
  assert.deepEqual(await s.endForDeactivation('org-1', OWNER), { canceled: false, left: null });
  assert.deepEqual(await setup({ rows: [] }).endForDeactivation('org-1', OWNER), { canceled: false, left: null });
});

test('a stored subscription that is marked as somebody else\'s is left alone, at Stripe and in the row', async () => {
  for (const [what, metadata, isOurs] of [
    ['another organization', { organizationId: 'org-2' }, false],
    ['this organization in another environment', { organizationId: 'org-1', environment: 'preview' }, false],
    ['another environment, without an organization', { environment: 'preview' }, false],
    ['this organization, of before environments were written down', { organizationId: 'org-1' }, true],
    ['no mark at all', {}, true]
  ]) {
    const one = () => ({ rows: [subscriptionRow()], stripe: { sub_x: stripeSubscription({ metadata }) } });
    const s = setup(one());
    assert.deepEqual(await s.endForDeactivation('org-1', OWNER), { canceled: isOurs, left: isOurs ? null : { id: 'sub_x', why: 'of_another' } }, what);
    assert.deepEqual([s.canceled, s.row().stripeSubscriptionId, s.state.history.length], isOurs ? [['sub_x'], null, 1] : [[], 'sub_x', 0], what);
    // A deletion leaves it too, with the customer it is on
    const gone = setup(one());
    assert.deepEqual(await gone.endForDeletion('org-1', OWNER), { isSubscriptionKept: !isOurs, isCustomerKept: !isOurs, otherCustomers: 0 }, what);
    assert.deepEqual([gone.canceled, gone.deleted], isOurs ? [['sub_x'], ['cus_1']] : [[], []], what);
  }
});

test('a stored subscription that cannot be looked at is not ended, and that is an error', async () => {
  const s = setup({ rows: [subscriptionRow()], stripe: { sub_x: down() } });
  await assert.rejects(s.endForDeactivation('org-1', OWNER), { type: 'StripeConnectionError' });
  assert.deepEqual([s.canceled, s.row().stripeSubscriptionId], [[], 'sub_x']);
});

test('one that had already ended is cleared; one that may still run is an error; an unknown one stays in the row', async () => {
  const over = setup({ stripe: { sub_old: ended('sub_old') } });
  assert.deepEqual(await over.endForDeactivation('org-1', OWNER), { canceled: true, left: null });
  assert.equal(over.row().stripeSubscriptionId, null);

  const refused = setup({ rows: [subscriptionRow()], stripe: { sub_x: stripeSubscription() }, cancelFails: down() });
  await assert.rejects(refused.endForDeactivation('org-1', OWNER), { type: 'StripeConnectionError' });
  assert.deepEqual([refused.row().status, refused.row().stripeSubscriptionId], ['active', 'sub_x']);

  const unknown = setup({ stripe: {} });
  assert.deepEqual(await unknown.endForDeactivation('org-1', OWNER), { canceled: false, left: { id: 'sub_old', why: 'unknown' } });
  assert.equal(unknown.row().stripeSubscriptionId, 'sub_old');
});

// ── Before an organization is deleted ──

const MINE = { metadata: { organizationId: 'org-1' } };
const several = more => setup({
  rows: [subscriptionRow()],
  customers: ['cus_1', 'cus_2'],
  stripe: {
    sub_x: stripeSubscription(),
    sub_second: stripeSubscription({ id: 'sub_second', ...MINE }),
    sub_other: stripeSubscription({ id: 'sub_other', customer: 'cus_2', status: 'past_due', ...MINE }),
    sub_foreign: stripeSubscription({ id: 'sub_foreign', customer: 'cus_2', metadata: { organizationId: 'org-2' } })
  },
  pages: [{ id: 'cs_1', customer: 'cus_1', ...MINE }, { id: 'cs_2', customer: 'cus_2', ...MINE }, { id: 'cs_foreign', customer: 'cus_2', metadata: { organizationId: 'org-2' } }],
  schedules: [{ id: 'sched_1', customer: 'cus_1', metadata: {} }, { id: 'sched_2', customer: 'cus_2', metadata: null }, { id: 'sched_foreign', customer: 'cus_2', metadata: { organizationId: 'org-2' } }],
  organizations: { 'org-1': 'inactive' },
  ...more
});

test('a deletion ends everything that could still charge, then the customer', async () => {
  const s = several();
  assert.deepEqual(await s.endForDeletion('org-1', OWNER), { isSubscriptionKept: false, isCustomerKept: false, otherCustomers: 1 });
  assert.deepEqual([s.closed, s.canceled, s.unscheduled, s.deleted], [['cs_1', 'cs_2'], ['sub_x', 'sub_second', 'sub_other'], ['sched_1', 'sched_2'], ['cus_1']]);
  assert.deepEqual([s.row().status, s.row().stripeSubscriptionId, s.stripe.sub_foreign.status], ['canceled', null, 'active']);
  // Again, with a customer that is gone
  assert.deepEqual(await s.endForDeletion('org-1', OWNER), { isSubscriptionKept: false, isCustomerKept: false, otherCustomers: 1 });
  assert.deepEqual([s.canceled.length, s.deleted], [3, ['cus_1']]);
});

test('a customer is deleted only when it is marked as this organization\'s', async () => {
  const unnamed = () => ({ sub_unnamed: stripeSubscription({ id: 'sub_unnamed', metadata: {} }), sub_mine: stripeSubscription({ id: 'sub_mine', ...MINE }) });
  for (const [what, mark, ended] of [
    ['no mark, of long ago', {}, ['sub_unnamed', 'sub_mine']],
    ['another organization', { organizationId: 'org-2' }, ['sub_mine']],
    ['another environment', { organizationId: 'org-1', environment: 'preview' }, ['sub_mine']]
  ]) {
    const s = setup({ rows: [subscriptionRow({ stripeSubscriptionId: null })], stripe: unnamed(), mark });
    assert.deepEqual(await s.endForDeletion('org-1', OWNER), { isSubscriptionKept: false, isCustomerKept: true, otherCustomers: 0 }, what);
    assert.deepEqual([s.canceled, s.deleted], [ended, []], what);
  }
});

test('a customer with something of somebody else on it is kept', async () => {
  const foreign = { customer: 'cus_1', metadata: { organizationId: 'org-2' } };
  for (const more of [{ stripe: { sub_foreign: stripeSubscription({ id: 'sub_foreign', ...foreign }) } }, { schedules: [{ id: 'sched_foreign', ...foreign }] }]) {
    const s = setup({ rows: [subscriptionRow({ stripeSubscriptionId: null })], ...more });
    assert.deepEqual(await s.endForDeletion('org-1', OWNER), { isSubscriptionKept: false, isCustomerKept: true, otherCustomers: 0 });
    assert.deepEqual([s.canceled, s.unscheduled, s.deleted], [[], [], []]);
  }
});

test('a subscription that is over but still listed does not stop a deletion', async () => {
  const s = setup({ rows: [subscriptionRow({ stripeSubscriptionId: null })], stripe: { sub_over: stripeSubscription({ id: 'sub_over', status: 'incomplete_expired', ...MINE }) }, cancelFails: down() });
  assert.deepEqual(await s.endForDeletion('org-1', OWNER), { isSubscriptionKept: false, isCustomerKept: false, otherCustomers: 0 });
  assert.deepEqual(s.deleted, ['cus_1']);
  const stored = setup({ rows: [subscriptionRow()], stripe: { sub_x: stripeSubscription({ status: 'incomplete_expired' }) }, cancelFails: down() });
  await stored.endForDeletion('org-1', OWNER);
  assert.deepEqual([stored.row().stripeSubscriptionId, stored.deleted], [null, ['cus_1']]);
});

test('everything at Stripe is read, also beyond the first 100', async (t) => {
  store = createSchemaDb({ organizations: [{ id: 'org-1', title: 'Company a', status: 'inactive' }], subscriptions: [subscriptionRow({ stripeSubscriptionId: null })] });
  const stripe = getStripe();
  const kinds = { subscriptions: stripe.subscriptions, schedules: stripe.subscriptionSchedules, pages: stripe.checkout.sessions };
  const open = Object.fromEntries(Object.keys(kinds).map(kind => [kind, Array.from({ length: 205 }, (_, i) => ({ id: `${kind}_${i}`, customer: 'cus_1', status: 'active', ...MINE }))]));
  for (const [kind, resource] of Object.entries(kinds)) {
    t.mock.method(resource, 'list', async ({ starting_after: after }) => {
      const from = after ? open[kind].findIndex(({ id }) => id === after) + 1 : 0;
      return { data: open[kind].slice(from, from + 100), has_more: from + 100 < open[kind].length };
    });
    t.mock.method(resource, kind === 'pages' ? 'expire' : 'cancel', async id => { open[kind] = open[kind].filter(one => one.id !== id); });
  }
  t.mock.method(stripe.customers, 'search', async () => ({ data: [] }));
  t.mock.method(stripe.customers, 'retrieve', async id => ({ id, ...MINE }));
  const { mock } = t.mock.method(stripe.customers, 'del', async () => ({}));
  const { organizationSyncWithin } = await import('../../src/lib/stripe/webhookHandlers.js');
  await organizationSyncWithin(8000).endForDeletion('org-1', OWNER);
  assert.deepEqual([open, mock.calls.map(({ arguments: [id] }) => id)], [{ subscriptions: [], schedules: [], pages: [] }, ['cus_1']]);
});

test('a deletion has nothing to end without a subscription, or with one Stripe does not know', async () => {
  const none = setup({ rows: [], customers: [] });
  await none.endForDeletion('org-1', OWNER);
  assert.deepEqual([none.canceled, none.deleted], [[], []]);
  const unknown = setup({ stripe: {} });
  await unknown.endForDeletion('org-1', OWNER);
  assert.deepEqual(unknown.deleted, ['cus_1']);
});

test('when Stripe does not know the stored customer either, nothing counts as ended', async () => {
  // As with the key of another Stripe account: everything looks unknown, and may still be charged
  for (const [what, row, customers] of [
    ['a customer and a subscription', {}, []],
    ['a subscription without a customer', { stripeCustomerId: null }, ['cus_1']]
  ]) {
    const s = setup({ rows: [subscriptionRow({ stripeSubscriptionId: 'sub_old', ...row })], stripe: {}, customers });
    assert.deepEqual(await s.endForDeactivation('org-1', OWNER), { canceled: false, left: { id: 'sub_old', why: 'nothing_known' } }, what);
    await assert.rejects(s.endForDeletion('org-1', OWNER), { name: 'NothingKnownError' }, what);
    assert.deepEqual([s.canceled, s.deleted, s.row().stripeSubscriptionId], [[], [], 'sub_old'], what);
  }
  const ended = setup({ rows: [subscriptionRow({ stripeSubscriptionId: null })], customers: [] });
  await assert.rejects(ended.endForDeletion('org-1', OWNER), { name: 'NothingKnownError' }, 'only a customer');
  // Stripe silent about the customer is not the same as not knowing it
  const silent = setup({ stripe: {}, customerFails: down() });
  await assert.rejects(silent.endForDeactivation('org-1', OWNER), { type: 'StripeConnectionError' });
});

test('a deletion does not go on while something may still charge', async () => {
  for (const [what, more] of [['a page', { closeFails: down() }], ['a subscription', { cancelFails: down() }], ['the customer', { deleteFails: down() }]]) {
    const s = several(more);
    await assert.rejects(s.endForDeletion('org-1', OWNER), what);
    assert.deepEqual(s.deleted, [], what);
  }
  // Only the one on another customer refuses
  const s = several({ rows: [subscriptionRow({ stripeSubscriptionId: null, status: 'canceled' })], cancelFails: down() });
  await assert.rejects(s.endForDeletion('org-1', OWNER), /still running/);
  assert.deepEqual(s.deleted, []);
});

// ── The two routes ──

function routes({ organization = {}, row = {}, stripe = {}, cancelFails } = {}) {
  store = createSchemaDb({
    organizations: [{ id: 'org-1', title: 'Company a', status: null, info: { note: 'kept' }, ...organization }],
    user: [{ id: 'u1', workos_user_id: 'w1', isActive: true }, { id: 'u2', workos_user_id: 'w2', isActive: true }],
    organization_memberships: [{ id: 1, organizationId: 'org-1', userId: 'u1' }, { id: 2, organizationId: 'org-2', userId: 'u2' }],
    subscription_plans: [{ id: 1, planId: 'professional', name: 'P', stripePriceId: 'price_pro' }],
    subscriptions: row ? [subscriptionRow({ updatedAt: new Date(0), ...row })] : []
  });
  const seen = { sessions: [], orgAtCancel: null };
  const client = getStripe();
  client.subscriptions.retrieve = async id => {
    if (stripe[id] instanceof Error) throw stripe[id];
    if (!stripe[id]) throw missing();
    return structuredClone(stripe[id]);
  };
  client.subscriptions.list = async () => ({ data: [] });
  client.customers.search = async () => ({ data: [] });
  client.checkout.sessions.list = async () => ({ data: [] });
  client.subscriptions.cancel = async (id, params, options) => {
    seen.orgAtCancel = store.tables.organizations[0].status;
    seen.usersAtCancel = store.tables.user.map(({ isActive }) => isActive);
    assert.deepEqual([options.timeout, options.maxNetworkRetries], [5000, 0]);
    if (cancelFails) throw cancelFails;
    stripe[id].status = 'canceled';
    return stripe[id];
  };
  client.customers.search = async () => ({ data: [] });
  client.customers.retrieve = async id => ({ id });
  client.checkout.sessions.create = async config => { seen.sessions.push(config); return { id: 'cs_1', url: 'https://pay.example' }; };
  return seen;
}

async function call(route, method, req) {
  const res = makeRes();
  const { error } = console;
  const lines = [];
  console.error = (...parts) => lines.push(JSON.stringify(parts));
  try {
    await route[method]({ method, url: '/', headers: {}, cookies: {}, ...req }, res);
  } catch (thrown) {
    return { status: thrown.statusCode, body: thrown.toJSON?.() ?? thrown, log: lines.join() };
  } finally { console.error = error; }
  return { status: res.statusCode, body: res.body, log: lines.join() };
}
const pay = () => call(checkout, 'POST', { query: {}, body: { planId: 'professional' }, orgContext: { organizationId: 'org-1', userId: 'u1' } });
// What the owner console shows about it afterwards
const onItsPage = () => {
  const [{ status, info }] = store.tables.organizations;
  const organization = { status, info, subscription: store.tables.subscriptions[0] };
  return { warning: stripeWarning(organization), left: leftToDeactivate(organization) };
};
const setActive = isActive => call(statusRoute, 'PUT', { query: { id: 'org-1' }, body: { isActive }, platformAdmin: { userId: 'owner-1' }, user: { id: 'owner-1' } });

test('checkout: an ended or unknown subscription makes room, whatever the stored status', async () => {
  for (const status of ['active', 'canceled', 'trialing', 'past_due']) {
    for (const stripe of [{ sub_x: ended('sub_x') }, {}]) {
      const seen = routes({ row: { status }, stripe });
      assert.equal((await pay()).status, 200, status);
      assert.equal(seen.sessions.length, 1);
      assert.equal(store.tables.subscriptions[0].stripeSubscriptionId, null);
      assert.equal(store.tables.subscription_history.at(-1).metadata.previousSubscriptionId, 'sub_x');
    }
  }
});

test('checkout: one that is still running leads to the billing portal, and a silent Stripe to "try again"', async () => {
  for (const status of ['active', 'trialing', 'past_due', 'unpaid']) {
    const seen = routes({ stripe: { sub_x: stripeSubscription({ status }) } });
    const { status: code, body } = await pay();
    assert.deepEqual([code, body.action, body.currentPlan, seen.sessions.length], [400, 'use_billing_portal', 'professional', 0]);
  }
  const seen = routes({ stripe: { sub_x: down() } });
  const { status, body } = await pay();
  assert.deepEqual([status, body.code, seen.sessions.length], [503, 'CHECKOUT_UNAVAILABLE', 0]);
  assert.doesNotMatch(body.error, /secret/);
  assert.equal(store.tables.subscriptions[0].stripeSubscriptionId, 'sub_x');
});

test('checkout: no payment page for a deactivated organization, in a plain sentence', async () => {
  for (const row of [{ status: 'canceled', stripeSubscriptionId: null }, { status: 'canceled' }, null]) {
    const seen = routes({ organization: { status: 'inactive' }, row, stripe: { sub_x: ended('sub_x') } });
    const before = store.tables.subscriptions.map(({ stripeSubscriptionId }) => stripeSubscriptionId);
    const { status, body } = await pay();
    assert.deepEqual([status, body.code, seen.sessions.length], [403, 'ORGANIZATION_DEACTIVATED', 0]);
    assert.match(body.error, /deactivated, so no payment was started and nothing was charged/);
    // What it still holds stays, so the owner console goes on showing it
    assert.deepEqual(store.tables.subscriptions.map(({ stripeSubscriptionId }) => stripeSubscriptionId), before);
  }
});

test('the route closes the organization, then ends the subscription, then switches off its people', async () => {
  const seen = routes({ stripe: { sub_x: stripeSubscription() } });
  const { status, body } = await setActive(false);
  assert.deepEqual([status, body.subscriptionCanceled, body.affectedUsers, 'warning' in body], [200, true, 1, false]);
  assert.equal(seen.orgAtCancel, 'inactive');
  assert.deepEqual(seen.usersAtCancel, [true, true]);
  const [organization] = store.tables.organizations;
  assert.deepEqual([organization.status, organization.info.note, organization.info.deactivatedBy], ['inactive', 'kept', 'owner-1']);
  assert.equal(organization.info.deactivatedUserCount, 1);
  assert.deepEqual([store.tables.subscriptions[0].status, store.tables.subscriptions[0].stripeSubscriptionId], ['canceled', null]);
  assert.deepEqual(store.tables.user.map(({ isActive }) => isActive), [false, true]);

  await setActive(true);
  assert.equal(store.tables.organizations[0].status, 'active');
});

test('when Stripe does not end it, the organization is closed all the same and the owner is told', async () => {
  routes({ stripe: { sub_x: stripeSubscription() }, cancelFails: down() });
  const { status, body, log } = await setActive(false);
  assert.deepEqual([status, body.subscriptionCanceled], [200, false]);
  assert.match(body.warning, /could not be ended at Stripe and may still be charged/);
  assert.equal(store.tables.organizations[0].info.deactivationFinishedAt, null);
  assert.deepEqual([store.tables.organizations[0].status, store.tables.subscriptions[0].stripeSubscriptionId], ['inactive', 'sub_x']);
  assert.doesNotMatch(log + JSON.stringify(body), /secret detail/);
});

test('a subscription of somebody else is left running, said once, and leaves nothing to finish', async () => {
  routes({ stripe: { sub_x: stripeSubscription({ metadata: { organizationId: 'org-1', environment: 'preview' } }) }, cancelFails: new Error('must not be ended') });
  const { status, body } = await setActive(false);
  assert.deepEqual([status, body.subscriptionCanceled, body.affectedUsers], [200, false, 1]);
  assert.match(body.warning, /^The subscription stored for it was left running: at Stripe it is marked as/);
  assert.ok(store.tables.organizations[0].info.deactivationFinishedAt);
  assert.equal(store.tables.subscriptions[0].stripeSubscriptionId, 'sub_x');
  // Its page doesn't advise ending it
  const shown = onItsPage();
  assert.deepEqual([shown.warning.severity, shown.left], ['info', []]);
  assert.match(shown.warning.text, /sub_x is not this organization's.*Leave it alone/);
  assert.doesNotMatch(shown.warning.text, /cancel/i);
});

test('one that Stripe does not know leaves nothing to finish either', async () => {
  routes({ stripe: {} });
  const { status, body } = await setActive(false);
  assert.deepEqual([status, body.subscriptionCanceled, 'warning' in body], [200, false, false]);
  assert.ok(store.tables.organizations[0].info.deactivationFinishedAt);
  const shown = onItsPage();
  assert.deepEqual([shown.warning.severity, shown.left], ['info', []]);
  assert.match(shown.warning.text, /does not know the subscription sub_x/);
});

test('with a key that knows nothing, the deactivation stays unfinished and says why', async () => {
  const stripe = {};
  routes({ stripe });
  getStripe().customers.retrieve = async () => { throw missing(); };
  const { status, body } = await setActive(false);
  assert.deepEqual([status, body.subscriptionCanceled], [200, false]);
  assert.match(body.warning, /knows neither its customer nor its subscription, so it may still be charged\. Check the Stripe key/);
  assert.equal(store.tables.organizations[0].info.deactivationFinishedAt, null);
  const shown = onItsPage();
  assert.deepEqual([shown.warning.severity, shown.left], ['error', ['the subscription was not ended']]);
  assert.match(shown.warning.text, /knows neither the customer nor the subscription sub_x.*Check the Stripe key/);
  // With the right key again, the same button ends it
  stripe.sub_x = stripeSubscription();
  assert.equal((await setActive(false)).body.subscriptionCanceled, true);
  assert.deepEqual([store.tables.organizations[0].info.subscriptionLeft, onItsPage().left], [null, []]);
});

test('the page: what was said about one subscription does not count for another, nor before it was said', async () => {
  const about = (info, id = 'sub_x') => ({ status: 'inactive', info, subscription: { stripeSubscriptionId: id } });
  for (const info of [null, {}, { subscriptionLeft: null }, { subscriptionLeft: { id: 'sub_before', why: 'of_another' } }]) {
    const { severity, text } = stripeWarning(about(info));
    assert.equal(severity, 'error');
    assert.match(text, /sub_x was not ended.*check there that it names this organization/);
    assert.deepEqual(leftToDeactivate(about(info)), ['the subscription was not ended']);
  }
  // Even while the rest is unfinished, it is not named as something to end
  const left = { subscriptionLeft: { id: 'sub_x', why: 'of_another' }, deactivationFinishedAt: null };
  assert.deepEqual(leftToDeactivate({ ...about(left), members: [{ isActive: true }] }), ['1 person is still switched on']);
  assert.equal(stripeWarning({ ...about(left), status: 'active' }), null);
});

test('what was said earlier stays when Stripe does not answer, and goes when it is over', async () => {
  const foreign = stripeSubscription({ metadata: { organizationId: 'org-2' } });
  const stripe = { sub_x: foreign };
  routes({ stripe });
  await setActive(false);
  stripe.sub_x = down();
  await setActive(false);
  assert.deepEqual(store.tables.organizations[0].info.subscriptionLeft, { id: 'sub_x', why: 'of_another' });
  stripe.sub_x = stripeSubscription();
  assert.equal((await setActive(false)).body.subscriptionCanceled, true);
  assert.equal(store.tables.organizations[0].info.subscriptionLeft, null);
});

test('a second call goes on where the first one stopped, and keeps its date', async () => {
  routes({ stripe: { sub_x: stripeSubscription() }, cancelFails: down() });
  const { updateMany } = store.db.user;
  store.db.user.updateMany = async () => { throw new Error('cut off'); };
  await assert.rejects(async () => { const { status, body } = await setActive(false); if (status !== 200) throw body; });
  const [{ status, info }] = store.tables.organizations;
  assert.equal(info.deactivationFinishedAt, null);
  assert.deepEqual([status, store.tables.subscriptions[0].stripeSubscriptionId, store.tables.user[0].isActive], ['inactive', 'sub_x', true]);

  store.db.user.updateMany = updateMany;
  getStripe().subscriptions.cancel = async () => { getStripe().subscriptions.retrieve = async () => ended('sub_x'); };
  const { body } = await setActive(false);
  assert.deepEqual([body.subscriptionCanceled, body.affectedUsers, 'warning' in body], [true, 1, false]);
  const [organization] = store.tables.organizations;
  assert.deepEqual([organization.info.deactivatedAt, organization.info.deactivatedUserCount], [info.deactivatedAt, 1]);
  assert.deepEqual([store.tables.subscriptions[0].stripeSubscriptionId, store.tables.user[0].isActive], [null, false]);

  assert.ok(organization.info.deactivationFinishedAt);

  // A third one finds nothing left to do
  const third = await setActive(false);
  assert.deepEqual([third.body.subscriptionCanceled, third.body.affectedUsers, store.tables.organizations[0].info.deactivatedUserCount], [false, 0, 1]);
});

test('while the subscription still runs, the history says what changed and not that it was canceled', async () => {
  const s = setup({ rows: [subscriptionRow({ status: 'trialing' })], stripe: { sub_x: stripeSubscription() }, cancelFails: down() });
  await assert.rejects(s.endForDeactivation('org-1', OWNER));
  assert.deepEqual(s.state.history.map(entry => [entry.eventType, entry.toStatus]), [['trial_ended', 'active']]);
  assert.equal(s.row().stripeSubscriptionId, 'sub_x');
});
