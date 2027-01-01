// Run with: node --test tests/unit/organizationCache.test.mjs
// The organisation and its subscription in the shared cache (store/api/organizationApi.js), on the real store.
// The organisation settings page shows one answer about the organisation and one about its subscription, so
// every part of it shows the same after a change; what shows is what the server answers, never guessed.
// The signed-in person is asked for again quietly: the page never shows its loader for it, and a failed
// answer never signs anybody out. Only stand-ins answer here: no call reaches Stripe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

// ---- the stand-in server: one organisation, one subscription
let server;
const reset = () => {
  server = {
    organization: { id: 'org-1', title: 'Made-up organisation', logo_url: null, sub_organizations: [{ id: 1, title: 'Made-up branch' }] },
    subscription: { planId: 'essential', status: 'active', cancelAtPeriodEnd: false },
    person: { id: 'person-1', organizationName: 'Made-up organisation', subscription: { planId: 'essential' } }
  };
};
reset();
let refuse = null; // { name, status, body }: the next request of that name is refused
const held = new Map(); // name → a promise its answers wait for
let sent = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  const body = method === 'GET' ? undefined : await request.clone().json().catch(() => undefined);
  sent.push(`${method} ${name}`);
  if (held.has(name)) await held.get(name).promise;
  if (refuse?.name === name) { const { status, body: refusal } = refuse; refuse = null; return Response.json(refusal, { status }); }
  const saved = {
    'organization/get-organization': () => ({ organization: server.organization, statistics: { projects: 2, instructors: 1, participants: 3 } }),
    'organization/update-organization': () => { server.organization = { ...server.organization, title: body.organizationName }; server.person.organizationName = body.organizationName; return { success: true, organization: server.organization }; },
    'organization/upload-logo': () => { server.organization = { ...server.organization, logo_url: 'https://example.test/made-up-logo.png' }; return { success: true, logoUrl: server.organization.logo_url }; },
    subscriptions: () => ({ subscription: server.subscription, usage: { projects: 2 } }),
    'subscriptions/plans': () => ({ plans: [{ planId: 'essential' }, { planId: 'professional' }] }),
    'subscriptions/payment-method': () => ({ paymentMethod: { brand: 'visa', last4: '4242' } }),
    'subscriptions/invoices': () => ({ invoices: [] }),
    'subscriptions/cancel': () => { server.subscription = { ...server.subscription, cancelAtPeriodEnd: true }; return { success: true }; },
    'subscriptions/reactivate': () => { server.subscription = { ...server.subscription, cancelAtPeriodEnd: false }; return { success: true }; },
    'subscriptions/change-plan': () => { server.subscription = { ...server.subscription, planId: body.planId }; server.person.subscription = { planId: body.planId }; return { success: true, message: 'Successfully upgraded to Professional' }; },
    'subscriptions/sync': () => ({ success: true, subscription: server.subscription }),
    'subscriptions/checkout': () => ({ url: 'https://example.test/made-up-checkout' }),
    'subscriptions/billing-portal': () => ({ url: 'https://example.test/made-up-portal' }),
    user: () => server.person
  }[name];
  return Response.json(saved ? saved() : {});
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('the organisation and its subscription', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const org = await load('store/api/organizationApi.js');
  const { fetchUser } = await load('store/reducers/user.js');
  globalThis.window = globalThis;
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const api = org.organizationApi.endpoints;
  const saved = (key) => store.getState().projectApi.queries[key];
  const person = () => store.getState().user;
  const open = async () => {
    store.dispatch(projectApi.util.resetApiState());
    store.dispatch(fetchUser.fulfilled({ id: 'person-1', organizationName: 'Before', subscription: { planId: 'before' } }, 'signed in'));
    const questions = Object.entries({
      organisation: api.getOrganization.initiate(), subscription: api.getSubscription.initiate(), plans: api.getPlans.initiate(),
      'payment method': api.getPaymentMethod.initiate(), invoices: api.getInvoices.initiate()
    }).map(([name, question]) => [name, store.dispatch(question)]);
    await rest();
    return questions;
  };

  await t.test('a change names what it changed; the person is asked again after a saved one', async () => {
    const BILLING = ['invoices', 'payment method', 'subscription'];
    // [the change, what is asked for again, whether the person is asked again]
    const changes = {
      'organisation saved': [() => api.updateOrganization.initiate({ organizationName: 'Renamed' }), ['organisation'], true],
      'logo uploaded': [() => api.uploadLogo.initiate({ imageData: 'eA==', contentType: 'image/png' }), ['organisation'], false],
      'sync from Stripe': [() => api.syncSubscription.initiate(), BILLING, true],
      'cancel': [() => api.cancelSubscription.initiate(), BILLING, true],
      'reactivate': [() => api.reactivateSubscription.initiate(), BILLING, true],
      'change plan': [() => api.changePlan.initiate({ planId: 'professional', interval: 'monthly' }), BILLING, true],
      'checkout (a Stripe page)': [() => api.startCheckout.initiate({ planId: 'professional' }), [], false],
      'billing portal (a Stripe page)': [() => api.openBillingPortal.initiate(), [], false]
    };
    for (const [change, [make, again, askedPerson]] of Object.entries(changes)) {
      reset();
      const questions = await open();
      const at = new Map(questions.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
      sent = [];
      await store.dispatch(make()).unwrap();
      await rest();
      assert.deepEqual(questions.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name).sort(), [...again].sort(), `${change}: asked for again`);
      assert.equal(sent.includes('GET user'), askedPerson, `${change}: the person asked again`);
      for (const [, question] of questions) question.unsubscribe();
    }
  });

  await t.test('what shows is the server\'s answer: the same everywhere, right after the click', async () => {
    reset();
    const questions = await open();
    const shown = () => api.getSubscription.select()(store.getState()).data.subscription;
    await store.dispatch(api.cancelSubscription.initiate()).unwrap(); await rest();
    assert.equal(shown().cancelAtPeriodEnd, true, 'cancelled at the end of the period, as stored');
    await store.dispatch(api.reactivateSubscription.initiate()).unwrap(); await rest();
    assert.equal(shown().cancelAtPeriodEnd, false);
    await store.dispatch(api.changePlan.initiate({ planId: 'professional' })).unwrap(); await rest();
    assert.equal(shown().planId, 'professional');
    assert.equal(person().user.subscription.planId, 'professional', 'the gates see the new plan');
    await store.dispatch(api.updateOrganization.initiate({ organizationName: 'Renamed' })).unwrap(); await rest();
    assert.equal(api.getOrganization.select()(store.getState()).data.organization.title, 'Renamed');
    assert.equal(person().user.organizationName, 'Renamed', 'the header sees the new name');
    for (const [, question] of questions) question.unsubscribe();
  });

  await t.test('the person is asked again quietly: no loader, and a failed answer signs nobody out', async () => {
    reset();
    const questions = await open();
    const loading = [];
    const stop = store.subscribe(() => { loading.push(person().isLoading); });
    await store.dispatch(api.changePlan.initiate({ planId: 'professional' })).unwrap(); await rest();
    assert.ok(!loading.includes(true), 'never loading');
    refuse = { name: 'user', status: 401, body: { error: 'Unauthorized' } };
    await store.dispatch(api.syncSubscription.initiate()).unwrap(); await rest();
    stop();
    assert.equal(person().isAuthenticated, true);
    assert.equal(person().user.subscription.planId, 'professional', 'as it was');
    for (const [, question] of questions) question.unsubscribe();
  });

  await t.test('a quiet answer without its database keeps the person, so the page and what is typed stay', async () => {
    reset();
    const questions = await open();
    const before = person().user;
    // The database briefly away: the route answers who, without where, and says so
    server.person = { id: 'person-1', dbUnavailable: true, organizationName: undefined, subscription: null };
    const seen = [];
    const stop = store.subscribe(() => { seen.push(person()); });
    await store.dispatch(api.changePlan.initiate({ planId: 'professional' })).unwrap(); await rest();
    stop();
    assert.ok(sent.includes('GET user'), 'asked');
    assert.equal(person().user, before, 'the person as they were');
    // AuthGuard shows its "try again" screen in place of the page only for a person with dbUnavailable
    assert.ok(seen.every((state) => !state.user?.dbUnavailable && !state.isLoading), 'never a person without the database, never loading');
    server.person = { id: 'person-1', organizationName: 'Back', subscription: { planId: 'professional' } };
    await store.dispatch(api.syncSubscription.initiate()).unwrap(); await rest();
    assert.equal(person().user.organizationName, 'Back', 'a whole answer later is taken');
    for (const [, question] of questions) question.unsubscribe();
  });

  await t.test('a refused change: the old value stays, its reason shows, and what shows is asked for again', async () => {
    reset();
    const questions = await open();
    const reason = async (make, general) => { try { await store.dispatch(make()).unwrap(); return 'saved'; } catch (error) { return org.refusalOf(error, general); } };
    sent = [];
    refuse = { name: 'subscriptions/cancel', status: 409, body: { success: false, message: 'This subscription has already ended. Choose a plan to subscribe again.', error: 'Conflict', code: 'CONFLICT' } };
    assert.equal(await reason(() => api.cancelSubscription.initiate(), 'Failed to cancel subscription'), 'This subscription has already ended. Choose a plan to subscribe again.');
    await rest();
    assert.ok(sent.includes('GET subscriptions'), 'the subscription is asked for again: the screen shows what is stored');
    assert.ok(!sent.includes('GET user'), 'a refused change asks nothing of the person');
    assert.equal(api.getSubscription.select()(store.getState()).data.subscription.cancelAtPeriodEnd, false, 'the old value stays');
    refuse = { name: 'subscriptions/change-plan', status: 502, body: { success: false, message: 'Stripe could not be reached. Nothing was changed.', error: 'Stripe could not be reached. Nothing was changed.', code: 'BAD_GATEWAY' } };
    assert.equal(await reason(() => api.changePlan.initiate({ planId: 'x' }), 'Failed to change plan'), 'Stripe could not be reached. Nothing was changed.');
    refuse = { name: 'organization/update-organization', status: 500, body: { error: 'Internal server error', code: 'INTERNAL_ERROR' } };
    assert.equal(await reason(() => api.updateOrganization.initiate({ organizationName: 'x' }), 'Failed to update organization'), 'Failed to update organization');
    assert.equal(api.getOrganization.select()(store.getState()).data.organization.title, 'Made-up organisation', 'the old name stays');
    refuse = { name: 'organization/upload-logo', status: 400, body: { error: 'Only images up to 2 MB', code: 'VALIDATION_ERROR' } };
    assert.equal(await reason(() => api.uploadLogo.initiate({}), 'Failed to upload logo'), 'Only images up to 2 MB');
    for (const [, question] of questions) question.unsubscribe();
  });

  await t.test('a saved organisation or logo shows at once, before the page has asked again', async () => {
    reset();
    const questions = await open();
    const shown = () => api.getOrganization.select()(store.getState()).data.organization;
    held.set('organization/get-organization', Promise.withResolvers());
    try {
      await store.dispatch(api.updateOrganization.initiate({ organizationName: 'Renamed' })).unwrap(); await rest();
      assert.equal(shown().title, 'Renamed', 'the saved answer shows while the page asks again');
      await store.dispatch(api.uploadLogo.initiate({ imageData: 'eA==', contentType: 'image/png' })).unwrap(); await rest();
      assert.equal(shown().logo_url, 'https://example.test/made-up-logo.png');
      refuse = { name: 'organization/update-organization', status: 400, body: { error: 'Made-up refusal' } };
      await store.dispatch(api.updateOrganization.initiate({ organizationName: 'Refused' })); await rest();
      assert.equal(shown().title, 'Renamed', 'a refused one changes nothing');
    } finally {
      held.get('organization/get-organization').resolve(); held.clear(); await rest();
    }
    for (const [, question] of questions) question.unsubscribe();
  });

  await t.test('plans are offered only when the answer says there is no subscription', () => {
    const answer = (state) => ({ isFetching: false, isUninitialized: false, isError: false, ...state });
    assert.deepEqual(org.subscriptionShown(answer({ currentData: { subscription: null } })), { state: 'none' });
    assert.deepEqual(org.subscriptionShown(answer({ currentData: { subscription: { planId: 'essential' } } })), { state: 'subscribed', subscription: { planId: 'essential' } });
    assert.equal(org.subscriptionShown(answer({ isUninitialized: true })).state, 'asking');
    assert.equal(org.subscriptionShown(answer({ isFetching: true, currentData: { subscription: null } })).state, 'asking');
    for (const [status, words] of [[401, 'Made-up: sign in'], [403, 'Made-up: admins only'], [404, 'Made-up: no organisation'], [500, undefined], ['FETCH_ERROR', undefined]]) {
      const shown = org.subscriptionShown(answer({ isError: true, error: { status, data: words && { error: words } }, currentData: { subscription: null } }));
      assert.equal(shown.state, 'unknown', `${status}: no plan offered`);
      assert.equal(shown.refusal, words ?? 'Failed to load subscription');
    }
  });

  await t.test('the page waits for the answers asked when it opened, not one from an earlier visit', async () => {
    const React = require('react');
    const { renderToString } = require('react-dom/server');
    const waiting = (...answers) => {
      let result;
      const Page = () => { result = org.useWaitingSinceOpen(...answers); return null; };
      renderToString(React.createElement(Page));
      return result;
    };
    const now = Date.now();
    assert.equal(waiting({ fulfilledTimeStamp: now - 60000 }), true, 'an earlier visit\'s answer: still waiting');
    assert.equal(waiting({ fulfilledTimeStamp: now + 60000 }), false, 'answered since it opened');
    assert.equal(waiting({ fulfilledTimeStamp: now + 60000 }, {}), true, 'until every answer is there');
    assert.equal(waiting({ isError: true, isFetching: false }), false, 'a failed answer ends the wait');
    assert.equal(waiting({ isError: true, isFetching: true }), true, 'not while it is asked again');
  });

});
