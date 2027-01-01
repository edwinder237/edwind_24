// Run with: node --test tests/unit/ownPlaces.test.mjs
// Somebody in two organizations has a place in each, and finds it again after switching (lib/organization/personPlace.js).
// The real routes behind the real checks, on a database in memory; the sign-in service is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const [SAM, BOSS] = ['user_SAM000000000', 'user_BOSS00000000'];
process.env.PLATFORM_ADMIN_USER_IDS = BOSS;
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
let store;
const atService = (one) => ({ object: 'organization_membership', id: one.workos_membership_id, user_id: SAM, status: one.status, role: { slug: one.workos_role }, organization_id: store.tables.organizations.find(({ id }) => id === one.organizationId).workos_org_id });
globalThis.fetch = async (request, { method = 'GET' } = {}) => {
  const { pathname, searchParams } = new URL(String(request));
  if (/\/users\/[^/]+$/.test(pathname)) return Response.json({ object: 'user', id: pathname.split('/').at(-1), email: 'sam@two.test', email_verified: true });
  if (pathname.endsWith('/organization_memberships')) return Response.json({ object: 'list', data: searchParams.get('user_id') === SAM ? memberships().map(atService) : [], list_metadata: {} });
  if (method === 'DELETE') return new Response(null, { status: 204 });
  throw new Error(`no test reaches the network: ${pathname}`);
};

useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { leaveOrganization, workIn } = await import('../../src/lib/organization/organizationPeople.js');
const { publicUserInfo } = await import('../../src/lib/onboarding/onboardingClaim.js');
const { default: switchOrganization } = await import('../../src/pages/api/organization/switch-parent-organization.js');
const { default: switchPlace } = await import('../../src/pages/api/organization/switch-organization.js');
const { default: ownerConsole } = await import('../../src/pages/api/internal/organizations/[id]/users/[userId].js');

const [HERE, THERE] = ['own-org', 'foreign-org'];
const THERE_TOO = 1002 + SHIFT;
const sam = () => store.tables.user.find(({ id }) => id === 'sam');
const memberships = () => store.tables.organization_memberships.filter(({ userId }) => userId === 'sam');
const member = (organizationId, workos_role, number = 1) => ({ id: `row-${organizationId}-${number}`, userId: 'sam', organizationId, workos_membership_id: `m-${organizationId}-${number}`, workos_role, status: 'active', cached_at: new Date(0), createdAt: new Date(0), updatedAt: new Date(0) });
const nothingKept = () => invalidateClaimsCache(SAM);
async function begin(role = 'member', place = 1002) {
  const tables = twoOrganizations();
  tables.user.push({ id: 'sam', workos_user_id: SAM, email: 'sam@two.test', name: 'Sam', firstName: 'Sam', lastName: 'S', password: 'x', isActive: true, deletedAt: null, sub_organizationId: place, info: { kept: 'sam' } });
  tables.user.push({ id: 'boss', workos_user_id: BOSS, email: 'boss@two.test', name: 'Boss', isActive: true, info: {} });
  tables.organization_memberships.push(member(HERE, role), member(THERE, role));
  store = createSchemaDb(tables);
  await nothingKept();
}
async function call(route, { method = 'POST', body = {}, query = {}, who = SAM, selected = HERE } = {}) {
  const res = makeRes();
  const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: who, sessionId: 'made-up' })}; csrf-token=made-up; edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`;
  await route({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  return { status: res.statusCode, body: res.body };
}
/** @returns {Promise<number|null>} Where they work after it */
async function goTo(organizationId) {
  const { status, body } = await call(switchOrganization, { body: { organizationId }, selected: organizationId === HERE ? THERE : HERE });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.subOrganization?.id ?? null, sam().sub_organizationId);
  return sam().sub_organizationId;
}
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

test('a member, a manager and an admin find their own place in both, as often as they switch', async () => {
  for (const [role, first] of [['member', null], ['manager', null], ['admin', 1001 + SHIFT], ['org-admin', 1001 + SHIFT]]) {
    await begin(role);
    assert.equal(await goTo(THERE), first, `${role}: a first time there`);
    sam().sub_organizationId = THERE_TOO; // somebody who manages it places them
    for (let again = 0; again < 2; again += 1) {
      assert.equal(await goTo(HERE), 1002, role);
      assert.equal(await goTo(THERE), THERE_TOO, role);
    }
    assert.deepEqual(sam().info, { kept: 'sam', places: { 'm-own-org-1': 1002 }, ...(first === null && { onboardingComplete: true }) });
  }
});

test('switching to where they are already changes nothing', async () => {
  for (const role of ['member', 'admin']) {
    await begin(role);
    assert.equal(await goTo(HERE), 1002);
    assert.deepEqual(sam().info, { kept: 'sam' });
  }
});

test('the only sub-organization there is theirs', async () => {
  await begin();
  store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id }) => id !== THERE_TOO);
  assert.equal(await goTo(THERE), 1001 + SHIFT);
});

test('the noted sub-organization was deleted, or belongs to another organization now: it doesn\'t count', async () => {
  const gone = {
    deleted: () => { store.tables.sub_organizations = store.tables.sub_organizations.filter(({ id }) => id !== 1002); },
    moved: () => { store.tables.sub_organizations.find(({ id }) => id === 1002).organizationId = THERE; }
  };
  for (const [what, happens] of Object.entries(gone)) {
    await begin();
    store.tables.sub_organizations.push({ ...store.tables.sub_organizations.find(({ id }) => id === 1001), id: 1003 }); // so none is the only one
    await goTo(THERE);
    happens();
    assert.equal(await goTo(HERE), null, what);
    assert.equal(sam().info.places?.['m-own-org-1'], undefined, `${what}: and the note is gone`);
  }
});

test('an organization or a membership that is off: nobody gets there, and their place waits', async () => {
  for (const [what, switchOff, switchOn] of [
    ['the organization', () => { store.tables.organizations.find(({ id }) => id === HERE).status = 'inactive'; }, () => { store.tables.organizations.find(({ id }) => id === HERE).status = 'active'; }],
    ['the membership', () => { memberships()[0].status = 'inactive'; }, () => { memberships()[0].status = 'active'; }]
  ]) {
    await begin();
    await goTo(THERE);
    const before = structuredClone(sam());
    switchOff();
    await nothingKept();
    assert.equal((await call(switchOrganization, { body: { organizationId: HERE }, selected: THERE })).status, 403, what);
    assert.deepEqual(sam(), before, what);
    switchOn();
    await nothingKept();
    assert.equal(await goTo(HERE), 1002, what);
  }
});

test('a membership that goes off after the check: they are not placed there', async () => {
  await begin();
  memberships()[1].status = 'inactive';
  assert.equal(await workIn(store.db, SAM, THERE), null);
  assert.equal(await workIn(store.db, SAM, THERE, THERE_TOO), null);
  assert.deepEqual([sam().sub_organizationId, sam().info], [1002, { kept: 'sam' }]);
});

test('without a membership row nobody is placed there, and whoever can switch has one', async () => {
  await begin();
  store.tables.organization_memberships = store.tables.organization_memberships.filter(({ organizationId }) => organizationId === HERE);
  assert.equal(await workIn(store.db, SAM, THERE, THERE_TOO), null);
  assert.deepEqual([sam().sub_organizationId, sam().info], [1002, { kept: 'sam' }]);
  // Listed by the sign-in service and not recorded yet: the row is written before they can switch
  const listed = { ...member(THERE, 'member'), id: 'not-recorded' };
  const { fetch } = globalThis;
  globalThis.fetch = async (request, options) => (new URL(String(request)).pathname.endsWith('/organization_memberships')
    ? Response.json({ object: 'list', data: [...memberships().filter(({ organizationId }) => organizationId === HERE), listed].map(atService), list_metadata: {} }) : fetch(request, options));
  try {
    await nothingKept();
    await goTo(THERE);
  } finally { globalThis.fetch = fetch; }
  assert.equal(memberships().find(({ organizationId }) => organizationId === THERE).status, 'active');
  assert.equal(sam().info.places['m-own-org-1'], 1002);
});

test('removed and invited again: the old place doesn\'t come back by itself', async () => {
  for (const isThere of [true, false]) { // whether they work in it when they are removed
    await begin();
    if (!isThere) await goTo(THERE);
    assert.equal(await leaveOrganization(store.db, 'sam', HERE), true);
    assert.equal(sam().info.places, undefined);
    store.tables.organization_memberships.push(member(HERE, 'member', 2));
    await nothingKept();
    assert.equal(await goTo(HERE), null);
  }
  // Ended at the sign-in service only: the same row has the number of the new membership then
  await begin();
  await goTo(THERE);
  memberships()[0].workos_membership_id = 'm-own-org-2';
  await nothingKept();
  assert.equal(await goTo(HERE), null);
  await goTo(THERE);
  assert.equal(sam().info.places, undefined, 'and the old note is gone');
});

test('two tabs that switch at once: both places are kept, and they work in one of them', async () => {
  await begin();
  await goTo(THERE);
  sam().sub_organizationId = THERE_TOO;
  await Promise.all([goTo(HERE), call(switchOrganization, { body: { organizationId: HERE }, selected: THERE }), call(switchOrganization, { body: { organizationId: THERE } })].map((one) => one.catch(() => {})));
  assert.deepEqual([await goTo(HERE), await goTo(THERE)], [1002, THERE_TOO]);
  // The person is held before they are read: otherwise the later one would write over the earlier one's note
  const steps = stepsOfTransactions(store.db);
  await workIn(store.db, SAM, HERE);
  assert.deepEqual(steps.map((one) => one.map(([what]) => what).filter((what) => what.startsWith('user.'))), [['user.updateMany', 'user.findUnique', 'user.update']]);
});

test('a sub-organization of the other organization can be chosen too, and the place left is noted', async () => {
  await begin('admin');
  assert.equal((await call(switchPlace, { body: { subOrganizationId: THERE_TOO } })).status, 200);
  assert.deepEqual([sam().sub_organizationId, sam().info.places], [THERE_TOO, { 'm-own-org-1': 1002 }]);
  assert.equal((await call(switchPlace, { body: { subOrganizationId: 1001 }, selected: THERE })).status, 200);
  assert.equal((await call(switchPlace, { body: { subOrganizationId: 1002 } })).status, 200);
  assert.deepEqual([sam().sub_organizationId, sam().info.places], [1002, { 'm-foreign-org-1': THERE_TOO }]);
});

test('the owner console places somebody in the other organization: their place here is noted', async () => {
  await begin();
  const save = (sub_organizationId, id = THERE) => call(ownerConsole, { method: 'PUT', who: BOSS, query: { id, userId: 'sam' }, body: { firstName: 'Sam', sub_organizationId } });
  const same = await save(1002);
  assert.equal(same.status, 200, JSON.stringify(same.body)); // the form sends what it has
  assert.deepEqual(sam().info, { kept: 'sam' });
  assert.equal((await save(THERE_TOO)).status, 200);
  assert.deepEqual([sam().sub_organizationId, sam().info.places], [THERE_TOO, { 'm-own-org-1': 1002 }]);
  await nothingKept();
  assert.equal(await goTo(HERE), 1002);
  assert.equal((await save('', HERE)).status, 200);
  assert.deepEqual([sam().sub_organizationId, sam().info.places], [null, { 'm-foreign-org-1': THERE_TOO }]);
});

test('the owner console places nobody in a sub-organization of another organization', async () => {
  await begin();
  const save = (sub_organizationId) => call(ownerConsole, { method: 'PUT', who: BOSS, query: { id: HERE, userId: 'sam' }, body: { firstName: 'Other', sub_organizationId } });
  for (const place of [THERE_TOO, 999]) { // another organization's, and one that isn't there
    const { status, body } = await save(place);
    assert.deepEqual([status, body.error], [400, "That sub-organization isn't one of this organization. Please choose another one."]);
    assert.deepEqual([sam().firstName, sam().sub_organizationId, sam().info], ['Sam', 1002, { kept: 'sam' }], 'and nothing else is saved');
  }
  assert.equal((await save(1001)).status, 200);
  assert.equal(sam().sub_organizationId, 1001);
  // Somebody who works elsewhere at the moment: the form sends that place back as it is
  sam().sub_organizationId = THERE_TOO;
  assert.equal((await save(THERE_TOO)).status, 200);
});

test('the notes stay on the server', () => {
  assert.deepEqual(publicUserInfo({ bio: 'b', places: { m: 1 } }), { bio: 'b' });
});
