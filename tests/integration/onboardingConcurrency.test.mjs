// Onboarding against a real PostgreSQL: requests at the same moment create
// one organisation; a stopped onboarding is finished by a retry; a request
// that lost its claim creates nothing.
//
// Needs a throwaway database with the app's tables (never a real one):
//   DATABASE_URL=<throwaway> npx prisma db push --skip-generate
//   TEST_DATABASE_URL=<throwaway> node --test tests/integration/onboardingConcurrency.test.mjs
// Without TEST_DATABASE_URL the tests are skipped. Not part of `pnpm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL not set';

let prisma;
let flow;
let claimLib;
if (url) {
  if (/neon\.tech|amazonaws|vercel|supabase/i.test(url)) throw new Error('Refusing to run against a hosted database');
  process.env.DATABASE_URL = url;
  register('../helpers/routeLoader.mjs', import.meta.url);
  prisma = (await import('../../src/lib/prisma.js')).default;
  flow = await import('../../src/lib/onboarding/onboardingFlow.js');
  claimLib = await import('../../src/lib/onboarding/onboardingClaim.js');
}

const PLAN = 'essential';
test.before(async () => {
  if (prisma) await prisma.subscription_plans.upsert({ where: { planId: PLAN }, create: { planId: PLAN, name: 'Essential', features: [], resourceLimits: {} }, update: {} });
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fake sign-in provider with small delays, so requests interleave. */
function fakeProvider({ failMemberships = 0, holdCreate = null } = {}) {
  const orgs = [];
  const memberships = [];
  return {
    orgs, memberships,
    organizations: {
      createOrganization: async (payload, options) => {
        if (holdCreate) await holdCreate;
        await pause(5);
        const prior = orgs.find((o) => o.key === options?.idempotencyKey);
        if (prior) return prior;
        const org = { id: `org_it_${Math.random().toString(36).slice(2)}`, key: options?.idempotencyKey };
        orgs.push(org);
        return org;
      },
    },
    userManagement: {
      listOrganizationMemberships: async ({ userId }) => { await pause(2); return { data: memberships.filter((m) => m.userId === userId) }; },
      createOrganizationMembership: async ({ userId, organizationId }) => {
        await pause(5);
        if (failMemberships > 0) { failMemberships -= 1; throw new Error('provider down'); }
        const m = { id: `om_it_${Math.random().toString(36).slice(2)}`, userId, organizationId, status: 'active', role: { slug: 'admin' } };
        memberships.push(m);
        return m;
      },
    },
  };
}

async function newPerson(label) {
  return prisma.user.create({
    data: {
      email: `${label}-${Date.now()}@example.test`, workos_user_id: `wu_${label}_${Date.now()}`,
      password: 'not-used', firstName: 'Test', lastName: label, info: { bio: 'kept' },
    },
  });
}

const run = (person, workos, now = Date.now()) => flow.completeOnboarding({
  db: prisma, workos, user: person, workosUserId: person.workos_user_id,
  input: { organizationName: `Org ${person.id}`, planId: PLAN }, now,
});
const orgsOf = (person) => prisma.organizations.findMany({ where: { createdBy: person.id } });

test.after(async () => {
  if (prisma) await prisma.$disconnect(); // a test process of its own, not the app's shared client in a route
});

/**
 * The database as the requests see it, except that the first write to the
 * person's row from each request waits until all of them have read the row:
 * every request then writes on the same stale read, the worst case.
 */
function racingDatabase(requests) {
  let waiting = 0;
  let open;
  const allRead = new Promise((resolve) => { open = resolve; });
  const firstWrite = new Set();
  const user = new Proxy(prisma.user, {
    get(target, name) {
      if (name !== 'updateMany') return (...args) => target[name](...args);
      return async (args) => {
        const caller = args?.data?.info?.onboarding?.claimId;
        if (caller && !firstWrite.has(caller) && firstWrite.size < requests) {
          firstWrite.add(caller);
          waiting += 1;
          if (waiting === requests) open();
          await Promise.race([allRead, pause(2000)]);
        }
        return target.updateMany(args);
      };
    },
  });
  return new Proxy(prisma, { get: (target, name) => (name === 'user' ? user : target[name]) });
}

test('five onboarding requests at the same moment create one organisation', { skip }, async () => {
  const person = await newPerson('race');
  const provider = fakeProvider();
  const db = racingDatabase(5);
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => flow.completeOnboarding({
    db, workos: provider, user: person, workosUserId: person.workos_user_id, input: { organizationName: 'Race', planId: PLAN },
  })));
  const won = results.filter((r) => r.status === 'fulfilled');
  assert.equal(won.length, 1, results.map((r) => r.reason?.message).join(' | '));
  for (const lost of results.filter((r) => r.status === 'rejected')) assert.equal(lost.reason.statusCode, 409);
  assert.equal((await orgsOf(person)).length, 1);
  assert.equal(provider.orgs.length, 1);
  const saved = await prisma.user.findUnique({ where: { id: person.id } });
  assert.equal(saved.sub_organizationId, won[0].value.subOrganization.id);
  assert.equal(saved.info.bio, 'kept');
  assert.equal(saved.info.onboarding.state, 'done');
});

test('stopped before the membership: a retry finishes the same organisation', { skip }, async () => {
  const person = await newPerson('retry');
  const provider = fakeProvider({ failMemberships: 1 });
  await assert.rejects(run(person, provider), (error) => error.statusCode === 503);
  let saved = await prisma.user.findUnique({ where: { id: person.id } });
  assert.equal(saved.info.onboarding.state, 'creating');
  assert.equal(saved.sub_organizationId, null, 'not linked without the membership');
  const [first] = await orgsOf(person);

  const own = await flow.findOwnOnboardingOrganization(prisma, saved);
  await flow.checkCanOnboard(prisma, saved, own);
  const second = await run(saved, provider, Date.now() + claimLib.CLAIM_STALE_MS + 1);
  assert.equal(second.organization.id, first.id);
  assert.equal((await orgsOf(person)).length, 1);
  assert.equal(provider.orgs.length, 1);
  assert.equal(await prisma.organization_memberships.count({ where: { userId: person.id } }), 1);
  saved = await prisma.user.findUnique({ where: { id: person.id } });
  assert.equal(saved.info.onboarding.state, 'done');
});

test('a slow request whose claim was taken over creates nothing more', { skip }, async () => {
  const person = await newPerson('slow');
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const slowProvider = fakeProvider({ holdCreate: hold });
  const start = Date.now();
  const slow = run(person, slowProvider, start);
  await pause(50); // the slow request has its claim and waits at the provider

  const fresh = await prisma.user.findUnique({ where: { id: person.id } });
  const quick = await run(fresh, fakeProvider(), start + claimLib.CLAIM_STALE_MS + 1);
  release();
  await assert.rejects(slow, (error) => error.statusCode === 409);
  const orgs = await orgsOf(person);
  assert.equal(orgs.length, 1);
  assert.equal(orgs[0].id, quick.organization.id);
});
