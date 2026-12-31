// Run with: node --test tests/unit/selectedOrganization.test.mjs
// Somebody who works in two organizations: the limits, the usage and the role are the ones of the
// organization that is selected, never of the one that happens to come first. The real routes behind the
// real checks; the outside services are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY', 'GOOGLE_MAPS_API_KEY', 'GEMINI_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const SAM = 'user_SAMSINTHETESTS';
let service; // the memberships that the sign-in service lists, in this order
globalThis.fetch = async (request) => {
  const { pathname, hostname } = new URL(String(request?.url ?? request));
  if (hostname === 'maps.googleapis.com') return Response.json({ status: 'OK', predictions: [], result: {} });
  if (pathname.endsWith(`/users/${SAM}`)) return Response.json({ object: 'user', id: SAM, email: 'sam@two.test', email_verified: true });
  if (pathname.endsWith('/organization_memberships')) return Response.json({ object: 'list', data: service, list_metadata: {} });
  throw new Error(`no test reaches the network: ${hostname}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

let store;
useAsSharedClient(() => store);
const { invalidateClaimsCache } = await import('../../src/lib/auth/claimsCache.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');
const route = async (path) => (await import(`../../src/pages/api/${path}.js`)).default;

const [OWN, FOREIGN] = ['own-org', 'foreign-org'];
const ROLE = { [OWN]: 'admin', [FOREIGN]: 'project-manager' };
/** Sam works in both, and their home is the first one. `plans`: the limits of each organization, null for no plan */
async function inBoth(plans = {}) {
  const tables = twoOrganizations();
  tables.user.push({ id: 'sam', workos_user_id: SAM, email: 'sam@two.test', username: 'sam', name: 'Sam', firstName: 'Sam', lastName: 'S', password: 'x', isActive: true, deletedAt: null, sub_organizationId: 1001, info: {} });
  tables.organization_memberships = [OWN, FOREIGN].map((id) => ({ id: `row-${id}`, userId: 'sam', organizationId: id, workos_membership_id: `m-${id}`, workos_role: ROLE[id], status: 'active', updatedAt: new Date(0) }));
  tables.subscriptions = Object.entries(plans).filter(([, limits]) => limits).map(([organizationId, customLimits], index) => ({ id: `plan-${index}`, organizationId, planId: 'essential', status: 'active', customLimits }));
  tables.usage_logs = [];
  store = createSchemaDb(tables);
  service = [OWN, FOREIGN].map((id) => ({ object: 'organization_membership', id: `m-${id}`, user_id: SAM, organization_id: id.replace('-org', '-workos-org'), status: 'active', role: { slug: ROLE[id] } }));
  for (const id of [OWN, FOREIGN]) invalidateSubscriptionCache(id);
  await invalidateClaimsCache(SAM);
}
async function call(path, selected, { method = 'POST', body = {}, query = {} } = {}) {
  const res = makeRes();
  const cookie = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: SAM, sessionId: 'made-up' })}`, 'csrf-token=made-up', ...(selected ? [`edwind_current_org=${encodeURIComponent(encrypt({ organizationId: selected }))}`] : [])].join('; ');
  await (await route(path))({ method, url: '/', query, body, headers: { cookie, 'x-csrf-token': 'made-up' } }, res);
  await new Promise(setImmediate); // the usage is written after the answer
  await new Promise(setImmediate);
  return { status: res.statusCode, body: res.body };
}
const FULL = { maxProjects: 0, maxProjectsPerMonth: 0, maxSmartPulsePerDay: 0 };
const ROOM = { maxProjects: 1000, maxProjectsPerMonth: 1000, maxSmartPulsePerDay: 7 };

test('who did it is the person of the session, and the sign-in service is not asked about them again', async () => {
  await inBoth({ [OWN]: ROOM });
  const { fetch } = globalThis;
  const asked = [];
  globalThis.fetch = async (request, ...rest) => { asked.push(new URL(String(request?.url ?? request)).pathname); return fetch(request, ...rest); };
  try {
    const query = { projectId: '1301' };
    const answers = [
      await call('projects/parking-lot', OWN, { method: 'GET', query }),
      await call('projects/parking-lot', OWN, { query, body: { title: 'One', type: 'issue' } }),
      await call('projects/parking-lot', OWN, { query, body: { items: [{ title: 'Two', type: 'issue' }] } }),
      await call('projects/parking-lot', OWN, { method: 'PUT', query: { ...query, id: '1621' }, body: { title: 'Changed' } }),
      await call('projects/updateAttendanceStatus', OWN, { body: { eventId: 1951, participantId: 1401, attendance_status: 'late' } }),
      await call('ai/summarize-session-notes', OWN, { body: { sessionNotes: 'short' } }),
      await call('projects/training-report-data', OWN, { method: 'GET', query })
    ];
    assert.deepEqual(answers.map(({ status }) => status), [200, 201, 201, 200, 200, 400, 200], JSON.stringify(answers));
  } finally {
    globalThis.fetch = fetch;
  }
  const { parking_lot_items: items, event_attendees: attendees } = store.tables;
  assert.deepEqual(['One', 'Two'].map((title) => items.find((item) => item.title === title).createdBy), [SAM, SAM]);
  assert.equal(items.find(({ id }) => id === 1621).updatedBy, SAM);
  assert.equal(attendees.find(({ eventsId, enrolleeId }) => eventsId === 1951 && enrolleeId === 1401).updatedby, SAM);
  assert.deepEqual(asked.filter((path) => path.includes('/users/')), []);
});

test('a project is made within the limits of the organization it is made in', async () => {
  const make = async (selected) => {
    const { status, body } = await call('projects/db-create-project', selected, { body: { newProject: { title: 'New one', cuid: 'c-1' } } });
    return [status, body.resource ?? null, store.tables.projects.some(({ title }) => title === 'New one')];
  };
  for (const [what, plans, selected, expected] of [
    ['the first one is full, the selected one is not', { [OWN]: FULL, [FOREIGN]: ROOM }, FOREIGN, [200, null, true]],
    ['the selected one is full, the first one is not', { [OWN]: ROOM, [FOREIGN]: FULL }, FOREIGN, [403, 'projects', false]],
    ['the first one is selected, and has room', { [OWN]: ROOM, [FOREIGN]: FULL }, OWN, [200, null, true]],
    ['only the month is full', { [OWN]: ROOM, [FOREIGN]: { ...ROOM, maxProjectsPerMonth: 0 } }, FOREIGN, [403, 'projects_per_month', false]],
  ]) {
    await inBoth(plans);
    assert.deepEqual(await make(selected), expected, what);
  }

  // Without a plan the smallest one counts, as before
  await inBoth({ [OWN]: ROOM, [FOREIGN]: null });
  const [project] = store.tables.projects.filter(({ sub_organizationId }) => sub_organizationId && store.tables.sub_organizations.find((one) => one.id === sub_organizationId).organizationId === FOREIGN);
  assert.ok(project, 'the other organization has projects');
  assert.deepEqual(await make(FOREIGN), [200, null, true]);
  await inBoth({ [OWN]: ROOM, [FOREIGN]: null });
  store.tables.projects.push(...Array.from({ length: 50 }, (_, index) => ({ ...project, id: 90000 + index, cuid: `c-${index}`, title: 'Old', createdAt: new Date(0) })));
  assert.deepEqual(await make(FOREIGN), [403, 'projects', false]);
});

test('usage is counted for the organization that is selected, and so is its daily limit', async () => {
  for (const [path, options] of [
    ['maps/load', {}],
    ['maps/autocomplete', { method: 'GET', query: { input: 'Main street' } }],
    ['maps/place-details', { method: 'GET', query: { placeId: 'p-1' } }],
  ]) {
    await inBoth({ [OWN]: ROOM, [FOREIGN]: ROOM });
    assert.equal((await call(path, FOREIGN, options)).status, 200, path);
    assert.deepEqual(store.tables.usage_logs.map(({ organizationId, userId }) => [organizationId, userId]), [[FOREIGN, SAM]], path);
  }

  const summaries = (organizationId, count) => Array.from({ length: count }, (_, id) => ({ id, organizationId, provider: 'gemini', action: 'summarize_session_notes', success: true, createdAt: new Date() }));
  await inBoth({ [OWN]: ROOM, [FOREIGN]: ROOM });
  store.tables.usage_logs = [...summaries(OWN, 5), ...summaries(FOREIGN, 2)];
  assert.deepEqual((await call('ai/smartpulse-usage', FOREIGN, { method: 'GET' })).body, { smartPulse: { used: 2, limit: 7, remaining: 5 } });

  // Too short, so nothing is asked of the AI service: only the limit is looked at here
  const summarize = async (plans) => {
    await inBoth(plans);
    return (await call('ai/summarize-session-notes', FOREIGN, { body: { sessionNotes: 'short' } })).status;
  };
  assert.equal(await summarize({ [OWN]: FULL, [FOREIGN]: ROOM }), 400);
  assert.equal(await summarize({ [OWN]: ROOM, [FOREIGN]: FULL }), 403);
  // Also for somebody without a home organization
  await inBoth({ [OWN]: ROOM, [FOREIGN]: FULL });
  store.tables.user.find(({ id }) => id === 'sam').sub_organizationId = null;
  assert.equal((await call('ai/summarize-session-notes', FOREIGN, { body: { sessionNotes: 'short' } })).status, 403);
});

test('the role that is shown is the one in the organization that is selected', async () => {
  const roles = async (selected) => {
    const shown = [];
    for (const [path, method] of [['user', 'GET'], ['user/profile', 'GET'], ['auth/refresh-user', 'POST']]) {
      const { status, body } = await call(path, selected, { method });
      assert.equal(status, 200, path);
      shown.push((body.user ?? body.profile ?? body).role);
    }
    return shown;
  };
  await inBoth();
  assert.deepEqual(await roles(FOREIGN), Array(3).fill('project-manager'));
  assert.deepEqual(await roles(OWN), Array(3).fill('admin'));
  assert.equal((await call('auth/refresh-user', FOREIGN)).body.user.organizationName, store.tables.organizations.find(({ id }) => id === FOREIGN).title);
});

test('no role from another organization when the service no longer lists the one that is selected', async () => {
  await inBoth();
  assert.equal((await call('user', FOREIGN, { method: 'GET' })).body.role, 'project-manager');
  service = service.filter(({ id }) => id !== `m-${FOREIGN}`); // just now: the claims of before are still kept
  for (const path of ['user', 'user/profile']) {
    const { status, body } = await call(path, FOREIGN, { method: 'GET' });
    assert.deepEqual([status, (body.profile ?? body.user ?? body).role], [200, 'User'], path);
  }
});

test('the owner console opens for somebody on the platform list, whatever their role and the billing are', async (t) => {
  const { PLATFORM_ADMIN_USER_IDS } = process.env;
  t.after(() => { process.env.PLATFORM_ADMIN_USER_IDS = PLATFORM_ADMIN_USER_IDS ?? ''; });
  for (const [listed, expected] of [[SAM, [true, undefined, true]], ['user_SOMEBODYELSE', [undefined, undefined, true]]]) {
    process.env.PLATFORM_ADMIN_USER_IDS = listed;
    await inBoth(); // without a plan, so there is something to pay
    const { subscription } = (await call('user', FOREIGN, { method: 'GET' })).body;
    assert.deepEqual([subscription.consoleOpen, subscription.ownerBypass, subscription.requiresCheckout], expected, listed);
  }
});

test('no route takes the first organization of a person for the one they work in', async () => {
  const known = { 'src/lib/features/featureAccess.js': 1, 'src/lib/features/featureMiddleware.js': 5 }; // not used by any route
  const found = {};
  for await (const path of glob('src/{pages/api,lib}/**/*.js', { cwd: new URL('../../', import.meta.url) })) {
    const count = [...readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').matchAll(/\borganizations(\?\.)?\[0\]/g)].length;
    if (count > 0) found[path.replaceAll('\\', '/')] = count;
    if (path.includes('pages')) assert.doesNotMatch(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'), /features\/featureMiddleware/, path);
  }
  assert.deepEqual(found, known);
});
