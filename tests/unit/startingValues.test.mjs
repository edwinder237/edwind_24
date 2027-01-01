// Run with: node --test tests/unit/startingValues.test.mjs
// What is written once in src/lib/constants.js and src/lib/appAddress.js, seen from the places that use it:
// the hours a project starts with, where files are stored, and the links back to the app.
// The database, the storage, the payment and the sign-in service are stand-ins: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute, makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
Object.assign(process.env, { NEXT_PUBLIC_APP_URL: 'https://app.test', CLOUDFLARE_ACCOUNT_ID: 'account', R2_TOKEN: 'token', STRIPE_SECRET_KEY: 'sk_test_placeholder', WORKOS_API_KEY: 'sk_test_placeholder', WORKOS_CLIENT_ID: 'client_placeholder' });
const calls = [];
globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
  calls.push({ method, url: String(url), body });
  return new Response(JSON.stringify({ object: 'user', id: 'user_a', email: 'own@example.test', success: true, result: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const CONTEXT = { subOrganizationIds: [1], subOrganizationId: 1, userId: 'user_a', organizationId: 'org-a' };
const HOURS = { startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', timezone: 'UTC', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] };
const START = new Date('2027-01-04T00:00:00');

let store;
let written;
function reset() {
  store = createSchemaDb({
    organizations: [{ id: 'org-a', title: 'Own', workos_org_id: 'org_own' }],
    sub_organizations: [{ id: 1, title: 'Team', organizationId: 'org-a' }],
    user: [{ id: 'u1', workos_user_id: 'user_a', email: 'own@example.test', sub_organizationId: 1 }],
    projects: [{ id: 10, title: 'Project', sub_organizationId: 1, startDate: START }],
    groups: [{ id: 21, groupName: 'Group', projectId: 10 }],
    curriculums: [{ id: 41, title: 'Curriculum', sub_organizationId: 1 }],
    project_curriculums: [{ id: 1, projectId: 10, curriculumId: 41 }],
    training_plans: [{ id: 201, title: 'Plan', curriculumId: 41, totalDays: 1 }]
  });
  // What the routes ask the database to store, before it adds defaults of its own
  written = [];
  const { create, upsert } = store.db.project_settings;
  store.db.project_settings.create = (args) => { written.push(args.data); return create(args); };
  store.db.project_settings.upsert = (args) => { written.push(args.create); return upsert(args); };
  // Made together with their project
  const createProject = store.db.projects.create;
  store.db.projects.create = (args) => { if (args.data.project_settings) written.push(args.data.project_settings.create); return createProject(args); };
}
reset();
useAsSharedClient(() => store);
const load = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;
const hoursOf = (settings) => Object.fromEntries(Object.keys(HOURS).map((name) => [name, settings[name]]));

for (const [name, method, body] of [
  ['projects/fetch-project-settings', 'GET', null],
  ['projects/import-agenda', 'POST', { projectId: 10, trainingPlanId: 201 }],
  ['projects/import-curriculum-schedule', 'POST', { projectId: 10, curriculumId: 41 }],
  ['projects/update-project-settings', 'PUT', { projectId: 10, startDate: '2027-02-01' }],
  ['projects/db-create-project', 'POST', { newProject: { cuid: 'new', title: 'New', startDate: '2027-02-01' } }]
]) {
  test(`${name}: a project without settings starts with the usual hours`, async () => {
    reset();
    await callRoute(await load(name), method, { body: body ?? {}, query: { projectId: '10' }, orgContext: CONTEXT });
    assert.equal(written.length, 1);
    assert.deepEqual(hoursOf(written[0]), HOURS);
  });
}

test('projects/fetchProjectSettings: shows the usual hours, and stores nothing', async () => {
  reset();
  const { statusCode, body } = await callRoute(await load('projects/fetchProjectSettings'), 'POST', { body: { projectId: 10 }, orgContext: CONTEXT });
  assert.equal(statusCode, 200, JSON.stringify(body));
  assert.deepEqual(hoursOf(body.settings ?? body.data.settings), HOURS);
  assert.deepEqual(written, []);
});

test('what somebody chose is kept', async () => {
  reset();
  await callRoute(await load('projects/db-create-project'), 'POST', { body: { newProject: { cuid: 'new', title: 'New', startDate: '2027-02-01', timezone: 'Europe/Paris' } }, orgContext: CONTEXT });
  const chosen = { startOfDayTime: '08:00', endOfDayTime: '16:00', lunchTime: '11:00-12:00', timezone: 'Asia/Tokyo', workingDays: ['saturday'] };
  await callRoute(await load('projects/update-project-settings'), 'PUT', { body: { projectId: 10, ...chosen }, orgContext: CONTEXT });
  assert.deepEqual(written.map(hoursOf), [{ ...HOURS, timezone: 'Europe/Paris' }, chosen]);
});

test('files are stored at the storage provider\'s address for the bucket', async () => {
  reset();
  calls.length = 0;
  const bucket = 'https://api.cloudflare.com/client/v4/accounts/account/r2/buckets/edwindblobs';
  const storage = await import('../../src/lib/r2-client-cloudflare.js');
  const key = (await import('../../src/lib/images/safeImages.js')).imageKey('places', 'org-a', 'image/png');
  await storage.putImageToR2(key, Buffer.from('x'), 'image/png');
  assert.deepEqual(calls.map(({ method, url }) => `${method} ${url}`), [`PUT ${bucket}/objects/${key}`]);

  calls.length = 0;
  const { statusCode, body } = await callRoute(await load('organization/upload-logo'), 'POST', { body: { organizationId: 'org-a', imageData: 'iVBORw0KGgoAAAANSUhEUg==' }, orgContext: { ...CONTEXT, role: 'admin' } });
  assert.equal(statusCode, 200, JSON.stringify(body));
  const [logo] = calls.filter(({ method }) => method === 'PUT');
  assert.match(logo.url, new RegExp(`^${bucket}/objects/organizations/org-a_\\d+\\.png$`));

  calls.length = 0;
  Object.assign(store.db.usage_logs, { groupBy: async () => [], aggregate: async () => ({ _sum: {}, _count: {} }) });
  await callRoute(await load('internal/usage/r2'), 'GET', { orgContext: CONTEXT });
  assert.deepEqual(calls.map(({ method, url }) => `${method} ${url}`), [`GET ${bucket}`]);
});

test('every question to the AI service goes to the one model, and the usage page names it', async () => {
  reset();
  calls.length = 0;
  process.env.GOOGLE_GEMINI_API_KEY = 'placeholder';
  const ai = await import('../../src/lib/ai/gemini.js');
  const quiet = console.error;
  console.error = () => {}; // the stand-in's answer is not a summary
  try {
    for (const ask of [() => ai.summarizeSessionNotes('Notes of the day'), () => ai.generateLearningSummary([{ date: '2027-02-01', keyHighlights: ['One'], challenges: [] }]), () => ai.testGeminiConnection()]) await ask().catch(() => {});
  } finally { console.error = quiet; }
  assert.deepEqual(calls.map(({ url }) => url.match(/models\/([^:]+):/)?.[1]), Array(3).fill('gemini-2.5-flash-lite'));

  Object.assign(store.db.usage_logs, { groupBy: async () => [], aggregate: async () => ({ _sum: {}, _count: {}, _avg: {} }) });
  store.db.$queryRaw = async () => [];
  const { body } = await callRoute(await load('internal/usage/gemini'), 'GET', { orgContext: CONTEXT });
  assert.ok(JSON.stringify(body).includes('"model":"gemini-2.5-flash-lite"'), JSON.stringify(body).slice(0, 400));
});

test('every link back leads to the app, whatever address the request names', async () => {
  const headers = { origin: 'https://other.test', host: 'other.test', referer: 'https://other.test/x', 'x-forwarded-host': 'other.test', 'x-forwarded-proto': 'http' };
  const { getStripe } = await import('../../src/lib/stripe/stripeService.js');
  const { stripeMetadata } = await import('../../src/lib/stripe/stripeEnvironment.js');
  reset();
  const sent = [];
  const stripe = getStripe();
  stripe.billingPortal.sessions.create = async (config) => { sent.push(config.return_url); return { url: 'https://pay.test' }; };
  stripe.customers.retrieve = async (id) => ({ id, metadata: stripeMetadata('org-a') });
  await store.db.subscription_plans.create({ data: { id: 1, planId: 'essential', name: 'Essential', stripePriceId: 'price_1' } });
  await store.db.subscriptions.create({ data: { organizationId: 'org-a', planId: 'essential', stripeCustomerId: 'cus_1', status: 'active' } });
  const portal = await callRoute(await load('subscriptions/billing-portal'), 'POST', { body: {}, headers, orgContext: CONTEXT });
  assert.equal(portal.statusCode, 200, JSON.stringify(portal.body));
  assert.deepEqual(sent, ['https://app.test/organization-settings']);

  // Two ways to the payment page: the button, and right after making the organization
  const pages = [];
  stripe.checkout.sessions.create = async (config) => { pages.push([config.success_url, config.cancel_url]); return { id: 'cs_1', url: 'https://pay.test' }; };
  stripe.customers.search = async () => ({ data: [] });
  stripe.customers.create = async ({ metadata }) => ({ id: 'cus_new', metadata });
  stripe.subscriptions.list = async () => ({ data: [] });
  const { firstCheckout } = await import('../../src/lib/onboarding/onboardingAnswer.js');
  for (const begin of [
    async () => callRoute(await load('subscriptions/checkout'), 'POST', { body: { planId: 'essential', interval: 'monthly' }, headers, orgContext: CONTEXT }),
    async () => firstCheckout({ organizationId: 'org-a', planId: 'essential', until: Date.now() + 5000 })
  ]) {
    await store.db.subscriptions.deleteMany({});
    const answer = await begin();
    assert.equal(pages.length, 1, JSON.stringify(answer?.body ?? answer));
    assert.deepEqual(pages.pop(), ['https://app.test/api/subscriptions/verify-checkout?session_id={CHECKOUT_SESSION_ID}', 'https://app.test/']);
  }

  const res = makeRes();
  let to;
  res.redirect = (status, url) => { to = new URL(url); };
  await (await load('auth/logout')).GET({ method: 'GET', headers, query: {}, cookies: { workos_session_id: 'session_1' } }, res);
  assert.equal(to.searchParams.get('return_to'), 'https://app.test/auth/post-logout');

  calls.length = 0;
  await (await load('auth/password-reset')).POST({ method: 'POST', headers, query: {}, body: {}, cookies: { workos_user_id: 'user_a' } }, makeRes());
  assert.ok(calls.some(({ body }) => body && JSON.parse(body).password_reset_url === 'https://app.test/password-reset'), JSON.stringify(calls));

  const { generateSignupAccountEmail } = await import('../../src/lib/email/templates/signup.js');
  assert.match(generateSignupAccountEmail().text, /Sign in here: https:\/\/app\.test\/api\/auth\/login\n/);
});
