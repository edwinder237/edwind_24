// Run with: node --test tests/unit/signupPause.test.mjs
// The sign-up pause switch: a new sign-up, or a signed-in person without an
// organisation creating one, is answered 503 before anything is created.
// Invited people (their organisation comes from the invitation) and people
// who already have an organisation are not affected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { model, makeRes } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

const { NEW_SIGNUPS_PAUSED, SIGNUPS_PAUSED_MESSAGE } = await import('../../src/lib/signup/signupPause.js');

// A step past the pause check: the test stops the route there
class ReachedCreate extends Error {}

function buildDb() {
  const created = [];
  const users = [
    // Signed in, no organisation yet: the person onboarding would create one
    { id: 1, workos_user_id: 'user_new', sub_organizationId: null },
    // Invited: the invitation gave them their organisation
    { id: 2, workos_user_id: 'user_invited', sub_organizationId: 7, info: { invitedBy: 9, pendingRole: 'member' } },
    // Already has an organisation
    { id: 3, workos_user_id: 'user_member', sub_organizationId: 8 },
  ];
  const stopAtCreate = (name) => ({
    create: async (args) => { created.push({ name, args }); throw new ReachedCreate(name); },
  });
  return {
    created,
    user: model(users),
    organizations: stopAtCreate('organizations'),
    sub_organizations: stopAtCreate('sub_organizations'),
  };
}

let db = buildDb();
globalThis.prisma = new Proxy({}, { get: (_, name) => db[name] });

// The onboarding route may ask the sign-in provider to create an organisation
// before its own database step; no request leaves the test.
process.env.WORKOS_API_KEY ||= 'sk_test_placeholder';
process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder';
const outbound = [];
globalThis.fetch = async (url) => { outbound.push(String(url)); throw new Error('no network in tests'); };

const load = (path) => import(new URL(`../../src/pages/api/${path}`, import.meta.url).href).then((m) => m.default);
// The sign-in caches start cleanup timers when they load; those must not keep
// the test run open.
const setIntervalBefore = globalThis.setInterval;
globalThis.setInterval = (...args) => setIntervalBefore(...args).unref();
const signupRoute = await load('signup/complete.js');
const onboardingRoute = await load('onboarding/complete.js');
globalThis.setInterval = setIntervalBefore;

async function post(route, { cookie = '', body = {} } = {}) {
  const res = makeRes();
  try {
    await route.POST({ method: 'POST', query: {}, body, headers: { cookie }, cookies: {} }, res);
  } catch (error) {
    if (!(error instanceof ReachedCreate)) throw error;
    res.reached = error.message;
  }
  return res;
}

test.beforeEach(() => {
  db = buildDb();
  outbound.length = 0;
});

test('the switch is on', () => {
  assert.equal(NEW_SIGNUPS_PAUSED, true);
});

test('a new sign-up is answered 503 and nothing is created', async () => {
  const res = await post(signupRoute, {
    body: { firstName: 'New', lastName: 'Person', email: 'new@example.test', password: 'placeholder', organizationName: 'Example' },
  });
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers['Retry-After'], '3600');
  assert.deepEqual(res.body, { success: false, paused: true, error: SIGNUPS_PAUSED_MESSAGE });
  assert.equal(db.created.length, 0);
  assert.equal(outbound.length, 0);
});

test('onboarding without an organisation is answered 503 and nothing is created', async () => {
  const res = await post(onboardingRoute, { cookie: 'workos_user_id=user_new', body: { organizationName: 'Example' } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers['Retry-After'], '3600');
  assert.equal(res.body.paused, true);
  assert.equal(res.body.error, SIGNUPS_PAUSED_MESSAGE);
  assert.equal(db.created.length, 0);
  assert.equal(outbound.length, 0);
});

test('an invited person, whose organisation comes from the invitation, never meets the pause', async () => {
  const res = await post(onboardingRoute, { cookie: 'workos_user_id=user_invited', body: { organizationName: 'Example' } });
  assert.notEqual(res.statusCode, 503);
  assert.equal(res.reached, 'organizations');
});

test('a person who already has an organisation is not affected', async () => {
  const res = await post(onboardingRoute, { cookie: 'workos_user_id=user_member', body: { organizationName: 'Example' } });
  assert.notEqual(res.statusCode, 503);
  assert.equal(res.reached, 'organizations');
});

test('the checks before the pause keep their answers', async () => {
  assert.equal((await post(onboardingRoute, { body: { organizationName: 'Example' } })).statusCode, 401);
  assert.equal((await post(onboardingRoute, { cookie: 'workos_user_id=user_new', body: {} })).statusCode, 400);
  assert.equal((await post(onboardingRoute, { cookie: 'workos_user_id=nobody', body: { organizationName: 'Example' } })).statusCode, 404);
});
