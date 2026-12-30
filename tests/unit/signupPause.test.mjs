// Run with: node --test tests/unit/signupPause.test.mjs
// The sign-up pause switch: while paused, the sign-up and onboarding routes
// answer 503 before anything is created. Invited people (their organisation
// comes from the invitation) and people who already have an organisation are
// never sent to onboarding, so sign-in is not affected for them.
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
    organizations: { ...model([]), ...stopAtCreate('organizations') },
    sub_organizations: { ...model([]), ...stopAtCreate('sub_organizations') },
    organization_memberships: model([]),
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
    if (error instanceof ReachedCreate) {
      res.reached = error.message;
    } else if (typeof error?.statusCode === 'number') {
      // As the route wrapper answers an application error
      res.statusCode = error.statusCode;
      res.body = error.toJSON();
    } else {
      throw error;
    }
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

test('onboarding: a person who already has an organisation, or an invited person, is refused (409), paused or not; nothing is created', async () => {
  for (const cookie of ['workos_user_id=user_invited', 'workos_user_id=user_member']) {
    const res = await post(onboardingRoute, { cookie, body: { organizationName: 'Example' } });
    assert.equal(res.statusCode, 409, cookie);
    assert.equal(res.body.error, 'You already belong to an organisation');
    assert.equal(res.reached, undefined, 'stopped before creating anything');
  }
  assert.equal(db.created.length, 0);
  assert.equal(outbound.length, 0);
});

test('invited people and people with an organisation never reach the pause: sign-in sends only people without one to onboarding', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (path) => readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');
  const guard = await read('components/AuthGuard.js');
  const callback = await read('pages/callback.js');
  const page = await read('pages/onboarding.js');
  // An invited person gets their organisation with the invitation, so neither rule sends them to onboarding
  assert.match(guard, /const needsOnboarding = !userInfo\.onboardingComplete && !user\.sub_organizationId;/);
  assert.match(callback, /if \(!userInfo\.onboardingComplete && !existingUser\.sub_organizationId\) \{\s*\/\/[^\n]*\n\s*needsOnboarding = true;/);
  // The page's notice is only for people without an organisation: payment step and return from checkout unchanged
  assert.match(page, /if \(NEW_SIGNUPS_PAUSED && !alreadyOnboarded && !showWelcome && checkout !== 'success'\) \{/);
  assert.ok(page.indexOf("NEW_SIGNUPS_PAUSED && !alreadyOnboarded") < page.indexOf('if (showPaymentStep)'), 'the notice comes before the form, the payment step keeps its place');
});

test('the checks before the pause keep their answers', async () => {
  assert.equal((await post(onboardingRoute, { body: { organizationName: 'Example' } })).statusCode, 401);
  assert.equal((await post(onboardingRoute, { cookie: 'workos_user_id=user_new', body: {} })).statusCode, 400);
  assert.equal((await post(onboardingRoute, { cookie: 'workos_user_id=nobody', body: { organizationName: 'Example' } })).statusCode, 404);
});
