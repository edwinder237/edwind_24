// Run with: node --test tests/unit/onboardingFlow.test.mjs
// Creating a person's first organisation: one onboarding at a time, a retry
// finishes the same organisation, membership decides who may onboard, and
// the onboarding record stays on the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { matches, model, callRoute } from '../helpers/stubDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder';
process.env.WORKOS_API_KEY ||= 'sk_test_placeholder';

const claimLib = await import('../../src/lib/onboarding/onboardingClaim.js');
const flow = await import('../../src/lib/onboarding/onboardingFlow.js');
const { claimOnboarding, assertClaim, recordProgress, onboardingOf, publicUserInfo, CLAIM_STALE_MS, ClaimLostError } = claimLib;
const { completeOnboarding, findOwnOnboardingOrganization, checkCanOnboard, checkProviderMemberships, ProviderUnavailableError } = flow;

// ---------- an in-memory database whose person rows behave like Prisma's ----------

let clock = 1_000_000;
const tick = () => new Date((clock += 1));

/** Person rows: every write moves updatedAt, as Prisma's @updatedAt does. */
function people(rows) {
  const pick = (row, select) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : { ...row });
  return {
    rows,
    findUnique: async ({ where, select }) => { const r = rows.find((x) => matches(x, where)); return r ? pick(r, select) : null; },
    count: async ({ where }) => rows.filter((x) => matches(x, where)).length,
    update: async ({ where, data }) => { const r = rows.find((x) => matches(x, where)); Object.assign(r, data, { updatedAt: tick() }); return { ...r }; },
    updateMany: async ({ where, data }) => {
      const { updatedAt, ...rest } = where;
      const hit = rows.filter((x) => matches(x, rest) && (!('updatedAt' in where) || +x.updatedAt === +updatedAt));
      for (const r of hit) Object.assign(r, data, { updatedAt: tick() });
      return { count: hit.length };
    },
  };
}

function withUpsert(m) {
  m.upsert = async ({ where, create, update }) => {
    const key = where.userId_organizationId;
    const r = m.rows.find((x) => x.userId === key.userId && x.organizationId === key.organizationId);
    if (r) { Object.assign(r, update); return { ...r }; }
    return m.create({ data: create });
  };
  return m;
}

function buildDb() {
  return {
    user: people([
      { id: 'u-new', email: 'new@example.test', sub_organizationId: null, updatedAt: tick(), info: { bio: 'kept' } },
      { id: 'u-other', email: 'other@example.test', sub_organizationId: 900, updatedAt: tick(), info: {} },
    ]),
    organizations: model([]),
    sub_organizations: model([{ id: 900, organizationId: 'org-elsewhere' }]),
    sub_organization_participant_role: model([]),
    system_roles: model([{ id: 5, slug: 'training_manager' }]),
    user_role_assignments: model([]),
    organization_memberships: withUpsert(model([])),
  };
}

/** A fake sign-in provider: one organisation per idempotency key. */
function fakeProvider({ failMemberships = 0, listFails = false, existing = [] } = {}) {
  const orgs = [];
  const memberships = [...existing];
  const provider = {
    orgs, memberships,
    organizations: {
      createOrganization: async (payload, options) => {
        const prior = orgs.find((o) => o.key === options?.idempotencyKey);
        if (prior) return prior;
        const org = { id: `org_p${orgs.length + 1}`, key: options?.idempotencyKey, name: payload.name };
        orgs.push(org);
        return org;
      },
    },
    userManagement: {
      listOrganizationMemberships: async ({ userId }) => {
        if (listFails) throw new Error('provider down');
        return { data: memberships.filter((m) => m.userId === userId) };
      },
      createOrganizationMembership: async ({ userId, organizationId }) => {
        if (failMemberships > 0) { failMemberships -= 1; throw new Error('provider down'); }
        const m = { id: `om_${memberships.length + 1}`, userId, organizationId, status: 'active', role: { slug: 'admin' } };
        memberships.push(m);
        return m;
      },
    },
  };
  return provider;
}

const person = (db, id = 'u-new') => db.user.rows.find((u) => u.id === id);
const run = (db, workos, extra = {}) => completeOnboarding({
  db, workos, user: { ...person(db) }, workosUserId: 'wu-new',
  input: { organizationName: 'Example' }, now: clock, ...extra,
});

let db = buildDb();
test.beforeEach(() => {
  db = buildDb();
});

// ---------- the claim ----------

test('of two claims at the same moment, exactly one wins', async () => {
  const results = await Promise.allSettled([claimOnboarding(db, 'u-new', { now: clock }), claimOnboarding(db, 'u-new', { now: clock })]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.statusCode, 409);
  assert.equal(person(db).info.bio, 'kept', 'other info kept');
});

test('a claim lost to an unrelated write is tried once more before refusing', async () => {
  const updateMany = db.user.updateMany;
  let first = true;
  db.user.updateMany = async (args) => {
    if (first) { first = false; person(db).updatedAt = tick(); } // a sign-in touched the row in between
    return updateMany(args);
  };
  const claim = await claimOnboarding(db, 'u-new', { now: clock });
  assert.equal(onboardingOf(person(db)).claimId, claim.claimId);
});

test('a fresh claim refuses another; a stale one is taken over with the same attempt; the slow first request stops', async () => {
  const first = await claimOnboarding(db, 'u-new', { now: clock });
  await assert.rejects(claimOnboarding(db, 'u-new', { now: clock + 1000 }), /in progress/);

  const second = await claimOnboarding(db, 'u-new', { now: clock + CLAIM_STALE_MS + 1 });
  assert.notEqual(second.claimId, first.claimId);
  assert.equal(second.attemptId, first.attemptId, 'same attempt: same idempotency key at the provider');
  await assert.rejects(assertClaim(db, 'u-new', first.claimId), ClaimLostError);
  await assert.rejects(recordProgress(db, 'u-new', first.claimId, { organizationId: 'x' }), ClaimLostError);
  assert.equal(onboardingOf(person(db)).organizationId, undefined, 'the stopped request recorded nothing');
});

test('a finished onboarding cannot be claimed again', async () => {
  person(db).info = { onboarding: { state: 'done', claimId: 'c', attemptId: 'a' } };
  await assert.rejects(claimOnboarding(db, 'u-new', { now: clock }), /already belong/);
});

// ---------- creating, and finishing after stopping halfway ----------

test('onboarding creates one organisation, sub-organisation, link and membership', async () => {
  const provider = fakeProvider();
  const result = await run(db, provider);
  assert.equal(db.organizations.rows.length, 1);
  assert.equal(provider.orgs.length, 1);
  assert.match(provider.orgs[0].key, /^edwind-onboarding-/);
  assert.equal(person(db).sub_organizationId, result.subOrganization.id);
  assert.equal(db.organization_memberships.rows.length, 1);
  assert.equal(onboardingOf(person(db)).state, 'done');
  assert.equal(person(db).info.bio, 'kept');
});

test('two onboardings at the same moment create one organisation', async () => {
  const provider = fakeProvider();
  const results = await Promise.allSettled([run(db, provider), run(db, provider)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(db.organizations.rows.length, 1);
  assert.equal(provider.orgs.length, 1);
});

test('stopped before the membership: a retry finishes the same organisation, nothing twice', async () => {
  const provider = fakeProvider({ failMemberships: 1 });
  await run(db, provider);
  assert.equal(onboardingOf(person(db)).state, 'creating', 'not done without the membership');
  assert.equal(provider.memberships.length, 0);

  const own = await findOwnOnboardingOrganization(db, person(db));
  await checkCanOnboard(db, person(db), own);
  await checkProviderMemberships(provider, 'wu-new', own);
  clock += CLAIM_STALE_MS + 1;
  const retried = await run(db, provider);
  assert.equal(retried.organization.id, db.organizations.rows[0].id, 'the same organisation');
  assert.equal(db.organizations.rows.length, 1);
  assert.equal(db.sub_organizations.rows.length, 2, 'one new sub-organisation (plus the other person\'s)');
  assert.equal(provider.orgs.length, 1);
  assert.equal(provider.memberships.length, 1);
  assert.equal(onboardingOf(person(db)).state, 'done');
});

test('stopped after creating at the provider, before recording it: the retry gets the same provider organisation', async () => {
  const provider = fakeProvider();
  const create = db.organizations.create;
  db.organizations.create = async () => { throw new Error('stopped'); };
  await assert.rejects(run(db, provider), /stopped/);
  db.organizations.create = create;
  // The record was put back to an older copy by another write: the key still holds
  const attemptId = onboardingOf(person(db)).attemptId;
  person(db).info = { ...person(db).info, onboarding: { ...onboardingOf(person(db)), workosOrgId: undefined } };
  clock += CLAIM_STALE_MS + 1;
  await run(db, provider);
  assert.equal(provider.orgs.length, 1, 'no second organisation at the provider');
  assert.equal(onboardingOf(person(db)).attemptId, attemptId);
});

test('the record lost to an older write: the organisation is found by its marker and finished', async () => {
  const provider = fakeProvider({ failMemberships: 1 });
  await run(db, provider);
  const marked = db.organizations.rows[0];
  person(db).info = { bio: 'kept' }; // an older copy of info written back
  person(db).sub_organizationId = null;
  const own = await findOwnOnboardingOrganization(db, person(db));
  assert.equal(own.organization.id, marked.id);
  await run(db, provider);
  assert.equal(db.organizations.rows.length, 1);
});

// ---------- condition 1: what a retry may continue ----------

test('a retry refuses anything not made by this onboarding, and creates nothing', async () => {
  const provider = fakeProvider({ failMemberships: 1 });
  await run(db, provider);
  // Each case looks the rows up again: the restore below replaces them
  const org = () => db.organizations.rows[0];
  const sub = () => db.sub_organizations.rows.find((s) => s.organizationId === org().id);
  const cases = [
    ['another person in it', () => db.user.rows.push({ id: 'u-x', sub_organizationId: sub().id, updatedAt: tick(), info: {} })],
    ['another membership in it', () => db.organization_memberships.rows.push({ userId: 'u-x', organizationId: org().id, status: 'active' })],
    ['another provider id', () => { org().workos_org_id = 'org_other'; }],
    ['a sub-organisation of another organisation recorded', () => { onboardingOf(person(db)).subOrganizationId = 900; }],
    ['no marker', () => { org().info = { ...org().info, createdByOnboarding: undefined }; }],
    ['the recorded organisation is gone', () => { onboardingOf(person(db)).organizationId = 'org-missing'; }],
  ];
  for (const [why, change] of cases) {
    const saved = structuredClone({ users: db.user.rows, orgs: db.organizations.rows, members: db.organization_memberships.rows });
    change();
    await assert.rejects(findOwnOnboardingOrganization(db, person(db)), /cannot be continued/, why);
    db.user.rows.splice(0, Infinity, ...saved.users);
    db.organizations.rows.splice(0, Infinity, ...saved.orgs);
    db.organization_memberships.rows.splice(0, Infinity, ...saved.members);
  }
});

// ---------- point 2: membership decides ----------

test('a person who is a member elsewhere is refused, even with no sub-organisation set', async () => {
  db.organization_memberships.rows.push({ userId: 'u-new', organizationId: 'org-elsewhere', status: 'active' });
  await assert.rejects(checkCanOnboard(db, person(db), null), /already belong/);
});

test('the provider decides too: a membership there refuses; an outage refuses with 503', async () => {
  await assert.rejects(checkProviderMemberships(fakeProvider({ existing: [{ userId: 'wu-new', organizationId: 'org_x', status: 'active' }] }), 'wu-new', null), /already belong/);
  await assert.rejects(checkProviderMemberships(fakeProvider({ listFails: true }), 'wu-new', null), ProviderUnavailableError);
  assert.deepEqual(await checkProviderMemberships(fakeProvider(), 'wu-new', null), []);
});

// ---------- the record stays on the server; nobody writes it from outside ----------

test('answers that send a person\'s info leave the onboarding record out', async () => {
  assert.deepEqual(publicUserInfo({ bio: 'b', onboarding: { claimId: 'c' } }), { bio: 'b' });
  const { readFile } = await import('node:fs/promises');
  for (const path of ['pages/api/user.js', 'pages/api/admin/users/[id]/index.js']) {
    const source = await readFile(new URL(`../../src/${path}`, import.meta.url), 'utf8');
    assert.match(source, /info: publicUserInfo\(/, path);
    assert.ok(!/info: (dbUser\?\.info \|\| \{\}|user\.info),/.test(source), `${path}: no raw info`);
  }
});

test('the profile route cannot write the onboarding record and keeps it', async () => {
  const record = { state: 'creating', claimId: 'c1', attemptId: 'a1', organizationId: 'org-1' };
  globalThis.prisma = {
    user: model([{ id: 'u-p', workos_user_id: 'wu-p', firstName: 'A', lastName: 'B', info: { bio: 'old', onboarding: record } }]),
  };
  const setIntervalBefore = globalThis.setInterval;
  globalThis.setInterval = (...args) => setIntervalBefore(...args).unref();
  const profile = (await import(new URL('../../src/pages/api/user/profile.js', import.meta.url).href)).default;
  globalThis.setInterval = setIntervalBefore;
  const res = await profile.PUT(
    { method: 'PUT', body: { bio: 'new', info: { onboarding: { claimId: 'x' } }, onboarding: { claimId: 'x' } }, cookies: { workos_user_id: 'wu-p' }, headers: {}, query: {} },
    { statusCode: 200, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} },
  ).catch((e) => e);
  const saved = globalThis.prisma.user.rows[0].info;
  assert.equal(saved.bio, 'new', 'the named field changes');
  assert.deepEqual(saved.onboarding, record, 'the record is neither written nor wiped');
});
