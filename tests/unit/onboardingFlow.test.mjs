// Run with: node --test tests/unit/onboardingFlow.test.mjs
// Creating a person's first organisation: one onboarding at a time, a retry
// finishes the same organisation, membership decides who may onboard, the
// first team is invited once, and the onboarding record stays on the server.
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
    findMany: async ({ where, select }) => rows.filter((x) => matches(x, where)).map((x) => pick(x, select)), // finds nobody in other capitals
    count: async ({ where }) => rows.filter((x) => matches(x, where)).length,
    create: async ({ data }) => { const r = { id: `u-${rows.length + 1}`, workos_user_id: null, _count: {}, ...data, updatedAt: tick() }; rows.push(r); return { ...r }; },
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

let databaseAhead = 0; // of this server's clock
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
    subscriptions: model([]),
    subscription_history: model([]),
    subscription_plans: model([{ planId: 'essential' }, { planId: 'professional' }]),
    // The database's clock, a person who is held, and one who is really deleted
    $queryRaw: async (parts) => (parts[0].startsWith('SELECT clock_timestamp()') ? [{ now: new Date(Date.now() + databaseAhead) }] : []),
    $executeRaw: async (parts, id) => { db.user.rows.splice(db.user.rows.findIndex((row) => row.id === id), 1); },
    // As a real one: when it fails, the person it made is gone
    async $transaction(work) {
      const before = this.user.rows.length;
      try { return await work(this); } catch (error) { this.user.rows.length = before; throw error; }
    },
  };
}

/** A fake sign-in provider: one organisation per idempotency key. */
function fakeProvider({ failMemberships = 0, listFails = false, existing = [], failOrgs = 0, onMembership = null, refuseInvitation = null } = {}) {
  const orgs = [];
  const memberships = [...existing];
  const invitations = [];
  const provider = {
    orgs, memberships, invitations,
    organizations: {
      createOrganization: async (payload, options) => {
        if (failOrgs > 0) { failOrgs -= 1; throw new Error('provider down'); }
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
      sendInvitation: async ({ email, organizationId }) => {
        if (refuseInvitation?.(email)) throw refuseInvitation(email);
        const invitation = { id: `inv_${invitations.length + 1}`, email, organizationId };
        invitations.push(invitation);
        return invitation;
      },
      listInvitations: async ({ email }) => {
        if (refuseInvitation?.(email)) throw refuseInvitation(email);
        return { data: invitations.filter((one) => one.email === email) };
      },
      createOrganizationMembership: async ({ userId, organizationId }) => {
        if (onMembership) await onMembership();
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
  input: { organizationName: 'Example', planId: 'essential' }, reason: 'Onboarding', now: clock, ...extra,
});
/** Everything that was made, here and at the provider */
const madeBy = (provider) => [db.organizations.rows.length, db.sub_organizations.rows.length - 1, db.subscriptions.rows.length, provider.orgs.length, provider.memberships.length];
const NOT_AGAIN = /cannot be continued/;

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

test('a finished onboarding is not claimed again, whether the person is still in the organisation or not', async () => {
  person(db).info = { onboarding: { state: 'done', claimId: 'c', attemptId: 'a', organizationId: 'org-gone' } };
  person(db).sub_organizationId = 900;
  await assert.rejects(claimOnboarding(db, 'u-new', { now: clock }), /already belong/);

  person(db).sub_organizationId = null;
  await assert.rejects(claimOnboarding(db, 'u-new', { now: clock }), NOT_AGAIN);
  assert.equal(onboardingOf(person(db)).claimId, 'c');
});

test('what a sign-up noted when it made the person stays in the record', async () => {
  person(db).info = { onboarding: { state: 'waiting', signup: 'which-one' } };
  await run(db, fakeProvider());
  assert.deepEqual([onboardingOf(person(db)).signup, onboardingOf(person(db)).state], ['which-one', 'done']);
});

test('after a failure the claim is let go, and only by the request that holds it', async () => {
  const provider = fakeProvider({ failOrgs: 1 });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  await run(db, provider); // at the same moment: no two minutes to wait
  assert.equal(onboardingOf(person(db)).state, 'done');

  db = buildDb();
  let second;
  const slow = fakeProvider({ onMembership: async () => { second ??= await claimOnboarding(db, 'u-new', { now: clock + CLAIM_STALE_MS + 1 }); } });
  await assert.rejects(run(db, slow), ClaimLostError);
  assert.deepEqual(onboardingOf(person(db)), { ...second.record }, 'the claim of the second request is as it was');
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
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  assert.equal(onboardingOf(person(db)).state, 'creating', 'not done without the membership');
  assert.equal(person(db).sub_organizationId, null, 'not linked without the membership');
  assert.equal(person(db).info.onboardingComplete, undefined, 'not marked onboarded');
  assert.equal(provider.memberships.length, 0);

  const own = await findOwnOnboardingOrganization(db, person(db));
  await checkCanOnboard(db, person(db), own);
  await checkProviderMemberships(provider, 'wu-new', own.organization.workos_org_id);
  const retried = await run(db, provider);
  assert.equal(retried.organization.id, db.organizations.rows[0].id, 'the same organisation');
  assert.equal(db.organizations.rows.length, 1);
  assert.equal(db.sub_organizations.rows.length, 2, 'one new sub-organisation (plus the other person\'s)');
  assert.equal(provider.orgs.length, 1);
  assert.equal(provider.memberships.length, 1);
  assert.equal(onboardingOf(person(db)).state, 'done');
});

test('a new membership that is not active yet doesn\'t count: 503, nobody linked, and nothing of it here', async () => {
  const provider = fakeProvider();
  const { createOrganizationMembership } = provider.userManagement;
  provider.userManagement.createOrganizationMembership = async (given) => ({ ...await createOrganizationMembership(given), status: 'pending' });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  assert.deepEqual([person(db).sub_organizationId, person(db).info.onboardingComplete, db.organization_memberships.rows.length], [null, undefined, 0]);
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
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  const marked = db.organizations.rows[0];
  person(db).info = { bio: 'kept' }; // an older copy of info written back
  person(db).sub_organizationId = null;
  const own = await findOwnOnboardingOrganization(db, person(db));
  assert.equal(own.organization.id, marked.id);
  await run(db, provider);
  assert.equal(db.organizations.rows.length, 1);
});

test('the mark at the end changes only itself: what somebody stored meanwhile stays, and a deleted organisation is refused', async () => {
  const meanwhile = (change) => run(db, fakeProvider(), { buildClaims: async () => change(db.organizations.rows) });
  await meanwhile(([made]) => { made.info = { ...made.info, logo_url: 'new.png' }; });
  const [{ info }] = db.organizations.rows;
  assert.deepEqual([info.logo_url, info.createdByOnboarding.finished, info.createdByOnboarding.userId], ['new.png', true, 'u-new']);

  db = buildDb();
  await assert.rejects(meanwhile((rows) => { rows.length = 0; }), /cannot be continued/);
  assert.deepEqual([person(db).info.onboardingComplete, person(db).sub_organizationId], [undefined, null]);
});

// ---------- condition 1: what a retry may continue ----------

test('a retry refuses anything not made by this onboarding, and creates nothing', async () => {
  const provider = fakeProvider({ failMemberships: 1 });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  // Each case looks the rows up again: the restore below replaces them
  const org = () => db.organizations.rows[0];
  const sub = () => db.sub_organizations.rows.find((s) => s.organizationId === org().id);
  const cases = [
    ['another person in it', () => db.user.rows.push({ id: 'u-x', sub_organizationId: sub().id, updatedAt: tick(), info: {} })],
    ['another membership in it', () => db.organization_memberships.rows.push({ userId: 'u-x', organizationId: org().id, status: 'active' })],
    ['another provider id', () => { org().workos_org_id = 'org_other'; }],
    ['a sub-organisation of another organisation recorded', () => { onboardingOf(person(db)).subOrganizationId = 900; }],
    ['no marker', () => { org().info = { ...org().info, createdByOnboarding: undefined }; }],
    ['made by someone else', () => { org().createdBy = 'u-other'; }],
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
  assert.deepEqual(publicUserInfo({ bio: 'b', onboarding: { claimId: 'c' }, endedMemberships: { m: 'now' } }), { bio: 'b' });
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
    $transaction: (work) => work(globalThis.prisma),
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

// ---------- review points ----------

const finish = await import('../../src/lib/onboarding/onboardingFinish.js');

test('the provider down when creating the organisation: 503, nobody linked; a retry finishes with the same key', async () => {
  const provider = fakeProvider({ failOrgs: 1 });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  assert.equal(person(db).sub_organizationId, null);
  assert.equal(person(db).info.onboardingComplete, undefined);
  assert.equal(provider.orgs.length, 0);

  const done = await run(db, provider);
  assert.equal(db.organizations.rows.length, 1, 'the same organisation here');
  assert.equal(done.organization.workos_org_id, provider.orgs[0].id, 'given its provider id on the retry');
  assert.equal(person(db).sub_organizationId, done.subOrganization.id);
  assert.equal(onboardingOf(person(db)).state, 'done');
});

test('the person is linked only from no sub-organisation (or this one)', async () => {
  // Something else links the person while the onboarding runs
  const provider = fakeProvider({ onMembership: async () => { person(db).sub_organizationId = 900; person(db).updatedAt = tick(); } });
  await assert.rejects(run(db, provider), /cannot be continued/);
  assert.equal(person(db).sub_organizationId, 900, 'not moved');
  assert.notEqual(onboardingOf(person(db)).state, 'done');
});

test('who finished an onboarding once does not start another, also when the record was lost', async () => {
  const provider = fakeProvider();
  const { organization } = await run(db, provider);
  const removed = () => { person(db).sub_organizationId = null; db.organization_memberships.rows.length = 0; provider.memberships.length = 0; };
  removed();
  assert.equal(await findOwnOnboardingOrganization(db, person(db)), null, 'nothing to continue');
  await assert.rejects(run(db, provider), NOT_AGAIN);
  person(db).info = { bio: 'kept' };
  await assert.rejects(findOwnOnboardingOrganization(db, person(db)), NOT_AGAIN);
  await assert.rejects(run(db, provider), NOT_AGAIN);
  assert.deepEqual(madeBy(provider), [1, 1, 1, 1, 0], 'the same as before, and no membership');
  assert.equal(organization.createdBy, 'u-new');
});

test('what is refused after the claim: a membership that came in between, here or at the provider, and an organisation that is not theirs alone', async () => {
  const active = { userId: 'wu-new', organizationId: 'org_x', status: 'active' };
  for (const [what, message, change, given] of [
    ['here', /already belong/, () => db.organization_memberships.rows.push({ userId: 'u-new', organizationId: 'org-elsewhere', status: 'active' })],
    ['ended here', NOT_AGAIN, () => db.organization_memberships.rows.push({ userId: 'u-new', organizationId: 'org-elsewhere', status: 'inactive' })],
    ['a sub-organisation', /already belong/, () => { person(db).sub_organizationId = 900; }],
    ['at the provider', /already belong/, null, { existing: [active] }],
    ['ended at the provider', NOT_AGAIN, null, { existing: [{ ...active, status: 'inactive' }] }],
    ['the provider is not asked', /unavailable/, null, { listFails: true }],
  ]) {
    db = buildDb();
    const before = { ...person(db) }; // as the route read it, before the change
    change?.();
    const provider = fakeProvider(given);
    const existing = provider.memberships.length;
    await assert.rejects(run(db, provider, { user: before }), message, what);
    assert.deepEqual(madeBy(provider), [0, 0, 0, 0, existing], what);
  }

  db = buildDb();
  const provider = fakeProvider({ failMemberships: 1 });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  const before = structuredClone(person(db));
  db.organization_memberships.rows.push({ userId: 'u-other', organizationId: db.organizations.rows[0].id, status: 'active' });
  await assert.rejects(run(db, provider, { user: before }), NOT_AGAIN);
  assert.equal(provider.memberships.length, 0);
});

test('an open invitation elsewhere does not refuse', async () => {
  const provider = fakeProvider({ existing: [{ id: 'om_p', userId: 'wu-new', organizationId: 'org_x', status: 'pending' }] });
  assert.equal((await checkProviderMemberships(provider, 'wu-new', null)).length, 1);
  await run(db, provider);
  assert.equal(onboardingOf(person(db)).state, 'done');
});

test('a membership in the own organisation that was ended or taken away is never given back', async () => {
  for (const [what, change] of [
    ['ended at the provider', (org, provider) => provider.memberships.push({ id: 'om_old', userId: 'wu-new', organizationId: org.workos_org_id, status: 'inactive' })],
    ['not accepted yet', (org, provider) => provider.memberships.push({ id: 'om_old', userId: 'wu-new', organizationId: org.workos_org_id, status: 'pending' })],
    ['known here, gone at the provider', (org) => db.organization_memberships.rows.push({ userId: 'u-new', organizationId: org.id, status: 'active' })],
  ]) {
    db = buildDb();
    const provider = fakeProvider({ failMemberships: 1 });
    await assert.rejects(run(db, provider), ProviderUnavailableError);
    change(db.organizations.rows[0], provider);
    const before = structuredClone([provider.memberships, db.organization_memberships.rows]);
    await assert.rejects(run(db, provider), NOT_AGAIN, what);
    assert.deepEqual([provider.memberships, db.organization_memberships.rows], before, what);
    assert.equal(person(db).sub_organizationId, null, what);
  }
});

test('the provider decides about the own membership: our row of it that lags behind is put right', async () => {
  const provider = fakeProvider({ failMemberships: 1 });
  await assert.rejects(run(db, provider), ProviderUnavailableError);
  const [org] = db.organizations.rows;
  db.organization_memberships.rows.push({ userId: 'u-new', organizationId: org.id, status: 'inactive', workos_role: 'admin' });
  provider.memberships.push({ id: 'om_old', userId: 'wu-new', organizationId: org.workos_org_id, status: 'active', role: { slug: 'member' } });
  await run(db, provider);
  assert.deepEqual([provider.memberships.length, db.organization_memberships.rows.length, db.organization_memberships.rows[0].status, db.organization_memberships.rows[0].workos_role], [1, 1, 'active', 'member']);
});

test('no step starts when the time is up; the next try goes on from there', async () => {
  const provider = fakeProvider();
  await assert.rejects(run(db, provider, { until: Date.now() - 1 }), ProviderUnavailableError);
  assert.deepEqual(madeBy(provider), [0, 0, 0, 0, 0]);
  const { create } = db.sub_organizations;
  let until;
  db.sub_organizations.create = async (args) => { const row = await create(args); until.passed = true; return row; };
  until = { passed: false, valueOf() { return this.passed ? 0 : Infinity; } };
  await assert.rejects(run(db, provider, { until }), ProviderUnavailableError);
  assert.deepEqual(madeBy(provider), [1, 1, 0, 1, 0]);
  assert.equal(person(db).info.onboardingComplete, undefined);
  await run(db, provider);
  assert.deepEqual(madeBy(provider), [1, 1, 1, 1, 1]);
});

test('whichever step fails: not marked as onboarded, and the next try finishes the same organisation', async () => {
  const steps = [['organizations', 'create'], ['sub_organizations', 'create'], ['subscriptions', 'create'], ['organization_memberships', 'upsert'], ['organizations', 'update']];
  for (const [table, call] of steps) {
    db = buildDb();
    const provider = fakeProvider();
    const works = db[table][call];
    db[table][call] = async () => { throw new Error('stopped'); };
    await assert.rejects(run(db, provider), /stopped/, `${table}.${call}`);
    assert.deepEqual([person(db).info.onboardingComplete, person(db).sub_organizationId, onboardingOf(person(db)).state], [undefined, null, 'creating'], `${table}.${call}`);
    db[table][call] = works;
    const { subOrganization } = await run(db, provider);
    assert.deepEqual(madeBy(provider), [1, 1, 1, 1, 1], `${table}.${call}`);
    assert.deepEqual([person(db).info.onboardingComplete, person(db).sub_organizationId, onboardingOf(person(db)).state], [true, subOrganization.id, 'done']);
  }
});

test('the claims are built from the memberships that were asked for once, with the new one', async (t) => {
  const provider = fakeProvider({ existing: [{ id: 'om_p', userId: 'wu-new', organizationId: 'org_x', status: 'pending' }] });
  const { listOrganizationMemberships } = provider.userManagement;
  let asked = 0;
  provider.userManagement.listOrganizationMemberships = (args) => { asked += 1; return listOrganizationMemberships(args); };
  const built = [];
  const now = Date.now() - 1000;
  databaseAhead = 90 * 1000;
  t.after(() => { databaseAhead = 0; });
  t.mock.timers.enable({ apis: ['Date'], now: now + 3 * 60 * 60 * 1000 }); // the difference is asked for again
  await run(db, provider, { now, buildClaims: async (id, memberships, askedAt) => { built.push([id, memberships.map((m) => m.id), askedAt]); throw new Error('no cache'); } });
  assert.deepEqual([asked, built], [1, [['wu-new', ['om_p', 'om_2'], now]]], 'and with the time from before they were asked for');
  const [{ cached_at, updatedAt }] = db.organization_memberships.rows;
  assert.deepEqual([cached_at.getTime(), updatedAt.getTime()], [now, Date.now()].map((time) => time + databaseAhead), 'our row has the times by the database\'s clock');
  assert.equal(onboardingOf(person(db)).state, 'done', 'claims are made again at the next request');
});

test('somebody on their own: the organisation says so', async () => {
  const { organization } = await run(db, fakeProvider(), { input: { organizationName: 'Example', planId: 'professional', isIndividual: true, teamSize: '50' } });
  assert.deepEqual([organization.type, organization.info.teamSize, organization.info.isIndividual, organization.info.selectedPlan], ['individual', '1', true, 'professional']);
  assert.equal(db.subscriptions.rows[0].status, 'trialing');
});

test('one subscription per organisation, also on a retry', async () => {
  db.subscriptions = model([]);
  db.subscription_history = model([]);
  db.subscription_plans = model([{ planId: 'essential' }]);
  await finish.createStartingSubscription(db, { organizationId: 'org-1', planId: 'essential', userId: 'u-new' });
  await finish.createStartingSubscription(db, { organizationId: 'org-1', planId: 'essential', userId: 'u-new' });
  assert.equal(db.subscriptions.rows.length, 1);
  assert.equal(db.subscription_history.rows.length, 1);
});

test('another plan at the next try: the subscription follows, unless it is paid', async () => {
  const start = (planId) => finish.createStartingSubscription(db, { organizationId: 'org-1', planId, userId: 'u-new', reason: 'Sign-up' });
  await start('essential');
  await start('professional');
  const [row] = db.subscriptions.rows;
  assert.deepEqual([db.subscriptions.rows.length, row.planId, row.status, row.trialEnd instanceof Date], [1, 'professional', 'trialing', true]);
  assert.deepEqual(db.subscription_history.rows.map(({ eventType, fromPlanId, toPlanId, reason }) => [eventType, fromPlanId, toPlanId, reason]), [['created', undefined, 'essential', 'Sign-up'], ['plan_changed', 'essential', 'professional', 'Sign-up']]);
  Object.assign(row, { stripeSubscriptionId: 'sub_1' });
  await start('essential');
  assert.equal(db.subscriptions.rows[0].planId, 'professional');
});

// ---------- the first team ----------

const { inviteFirstTeam, FIRST_TEAM_LIMIT } = await import('../../src/lib/onboarding/firstTeam.js');
const to = (...names) => names.map((name) => ({ email: `${name}@example.test`, role: 'member' }));
const invite = (provider, organization, teamInvites, extra = {}) => inviteFirstTeam({
  db, workos: provider, workosUserId: 'wu-new', organization: { organizationId: organization.id, workosOrgId: organization.workos_org_id }, teamInvites, now: clock, turn: 0, ...extra,
});
async function finished(options) {
  person(db).workos_user_id = 'wu-new';
  const provider = fakeProvider(options);
  const { organization } = await run(db, provider);
  return { provider, organization, sentTo: () => provider.invitations.map(({ email }) => email.split('@')[0]) };
}

test('the first team: each address once, however often it is asked for, and five in all', async () => {
  const { provider, organization, sentTo } = await finished();
  assert.deepEqual(await invite(provider, organization, to('a', 'b', 'a')), { left: 0 });
  assert.deepEqual(await invite(provider, organization, to('A', 'b')), { left: 0 });
  assert.deepEqual(await invite(provider, organization, to('c', 'd', 'e', 'f')), { left: 0 });
  assert.deepEqual(await invite(provider, organization, to('g')), { left: 0 });
  assert.deepEqual([sentTo(), FIRST_TEAM_LIMIT], [['a', 'b', 'c', 'd', 'e'], 5]);
  assert.equal(db.user.rows.filter((u) => u.info?.invitedToOrganizationId === organization.id).length, 5);
  const noted = onboardingOf(person(db)).invited;
  assert.deepEqual(new Set(Object.values(noted)), new Set(['settled']));
  assert.doesNotMatch(JSON.stringify(noted), /@|example/, 'no address in the record');
  for (const nothing of [undefined, null, 'a@example.test', [], [null, {}, { email: ' ' }, { email: ['x@example.test'] }]]) assert.deepEqual(await invite(provider, organization, nothing), { left: 0 });
});

test('the first team: what failed or was not begun can be asked for again, what was sent is not sent again', async () => {
  const failing = new Set(['b@example.test']);
  const { provider, organization, sentTo } = await finished({ refuseInvitation: (email) => failing.has(email) && Object.assign(new Error('key refused'), { status: 401 }) });
  assert.deepEqual(await invite(provider, organization, to('a', 'b', 'c')), { left: 2 });
  failing.clear();
  assert.deepEqual(await invite(provider, organization, to('a', 'b', 'c'), { until: Date.now() - 1 }), { left: 2 });
  assert.deepEqual(await invite(provider, organization, to('a', 'b', 'c')), { left: 0 });
  assert.deepEqual(sentTo(), ['a', 'b', 'c']);
  // One refused person is not asked for for ever
  failing.add('d@example.test');
  provider.userManagement.sendInvitation = async () => { throw Object.assign(new Error('refused'), { status: 422 }); };
  assert.deepEqual(await invite(provider, organization, to('d')), { left: 0 });
});

test('the first team: who asks doesn\'t learn whether an address has an account here already', async () => {
  const turn = 200; // more than an invitation takes here
  const ask = async (isKnown, { status, until } = {}) => {
    db = buildDb();
    const { provider, organization, sentTo } = await finished({ refuseInvitation: () => status && Object.assign(new Error('refused'), { status }) });
    const { sendInvitation } = provider.userManagement;
    provider.userManagement.sendInvitation = async (invitation) => { await new Promise((resolve) => { setTimeout(resolve, turn / 2); }); return sendInvitation(invitation); };
    if (isKnown) for (const { email } of to('a', 'b', 'c')) db.user.rows.push({ id: `known-${email}`, email, username: email, isActive: true, info: {} });
    const begun = performance.now();
    const answer = await invite(provider, organization, to('a', 'b', 'c'), { turn, ...(until && { until: Date.now() + until }) });
    const { onboardedAt, ...info } = person(db).info;
    return { seen: [answer, Math.floor((performance.now() - begun + 5) / turn), Object.values(onboardingOf({ info }).invited)], sent: sentTo().length };
  };
  for (const [what, options, expected, sent] of [
    ['as always', {}, [{ left: 0 }, 3, ['settled', 'settled', 'settled']], 3],
    ['too little time', { until: 1.5 * turn }, [{ left: 1 }, 2, ['settled', 'settled', 'asked']], 2],
    ['the service refuses', { status: 401 }, [{ left: 3 }, 1, ['asked', 'asked', 'asked']], 0],
  ]) {
    const [unknown, known] = [await ask(false, options), await ask(true, options)];
    assert.deepEqual(unknown, { seen: expected, sent }, what);
    assert.deepEqual(known, { seen: expected, sent: 0 }, `${what}, with an account`);
  }
});

test('the first team: only by the person who made this organisation, on the first day', async () => {
  const { provider, organization } = await finished();
  const refused = (change, extra) => {
    const saved = structuredClone(person(db));
    change?.(person(db));
    return assert.rejects(invite(provider, organization, to('a'), extra), (error) => error.statusCode === 403).finally(() => Object.assign(person(db), saved));
  };
  await refused(null, { workosUserId: 'wu-somebody' });
  await refused(null, { organization: { organizationId: 'org-elsewhere', workosOrgId: 'org_x' } });
  await refused(null, { now: clock + 25 * 60 * 60 * 1000 });
  await refused((row) => { row.info.onboarding.state = 'creating'; });
  await refused((row) => { delete row.info.onboarding; });
  await refused((row) => { delete row.info.onboardedAt; });
  assert.equal(provider.invitations.length, 0);
});

test('the first team: two requests at the same moment do not go over five addresses, and keep what else is written', async () => {
  const { provider, organization } = await finished();
  await Promise.all([invite(provider, organization, to('a', 'b', 'c')), invite(provider, organization, to('d', 'e', 'f'))]);
  assert.equal(Object.keys(onboardingOf(person(db)).invited).length, 5);
  assert.equal(provider.invitations.length, 5);
  assert.deepEqual([person(db).info.bio, person(db).info.onboardingComplete], ['kept', true]);
});
