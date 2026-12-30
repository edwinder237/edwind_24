// Run with: node --test tests/unit/calendarSync.test.mjs
// "Sync now", from the request to the calendars: the real route and sync service, on a database of
// two organizations. The Google and Microsoft services are stand-ins that keep what they are sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

// The two services are replaced before anything is imported, so nothing can reach the network
const STAND_IN = `
const keep = (provider, action) => async (token, ...rest) => {
  const [data, id] = action === 'create' ? [rest[0], null] : [rest[1], rest[0]];
  globalThis.sentToCalendars.push({ provider, action, token, id, data });
  return { id: provider + '-' + globalThis.sentToCalendars.length };
};
const never = async () => { throw new Error('not expected in this test'); };
`;
const service = (provider) => `data:text/javascript,${encodeURIComponent(`${STAND_IN}
export const createEvent = keep('${provider}', 'create'), updateEvent = keep('${provider}', 'update');
export const deleteEvent = never, refreshAccessToken = never;`)}`;
const hook = `
const services = ${JSON.stringify({ google: service('google'), microsoft: service('microsoft') })};
export async function resolve(specifier, context, next) {
  const found = /\\/(google|microsoft)CalendarService(\\.js)?$/.exec(specifier);
  return found ? { url: services[found[1]], format: 'module', shortCircuit: true } : next(specifier, context);
}`;
register('../helpers/routeLoader.mjs', import.meta.url);
register(`data:text/javascript,${encodeURIComponent(hook)}`);

process.env.CALENDAR_TOKEN_ENCRYPTION_KEY = '0'.repeat(64); // for the made-up tokens below

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY);
const event = (id, projectId, title, day = 5) => ({ id, projectId, title, start: inDays(day), end: inDays(day + 0.1), allDay: false });

let store;
async function reset() {
  globalThis.sentToCalendars = [];
  const { encrypt } = await import('../../src/lib/calendar/encryption.js');
  const calendar = (id, userId, provider, extra = {}) => ({ id, userId, provider, isActive: true, accessToken: encrypt(`token-${id}`), refreshToken: encrypt(`refresh-${id}`), tokenExpiresAt: inDays(1), lastSyncError: null, lastSyncAt: null, ...extra });
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a' }, { id: 'u-b', workos_user_id: 'user_b' }],
    projects: [
      { id: 10, title: 'Project A', projectStatus: 'scheduled', sub_organizationId: 1, CreatedBy: 'u-a' },
      { id: 11, title: 'Colleague project A', projectStatus: 'in_progress', sub_organizationId: 2, CreatedBy: 'u-c' },
      { id: 12, title: 'Finished project A', projectStatus: 'completed', sub_organizationId: 1, CreatedBy: 'u-a' },
      // Created by the same person, who works for both organizations
      { id: 90, title: 'Project B', projectStatus: 'scheduled', sub_organizationId: 9, CreatedBy: 'u-a' }
    ],
    courses: [{ id: 5, title: 'Course A', sub_organizationId: 1 }],
    rooms: [],
    events: [event(101, 10, 'A soon'), event(102, 10, 'A past', -5), event(103, 11, 'A colleague'), event(104, 12, 'A finished'), event(901, 90, 'B soon'), event(902, 90, 'B past', -5)],
    calendar_integrations: [calendar('ga', 'u-a', 'google'), calendar('ma', 'u-a', 'microsoft'), calendar('old', 'u-a', 'google', { isActive: false }), calendar('gb', 'u-b', 'google')],
    calendar_event_mappings: []
  });
}
await reset();
useAsSharedClient(() => store);

async function syncNow(body = {}, context = {}) {
  const route = (await import('../../src/pages/api/calendar-integrations/sync.js')).default;
  const orgContext = { userId: 'user_a', subOrganizationIds: [1, 2], isAdmin: true, permissions: [], ...context };
  return callRoute(route, 'POST', { body, orgContext });
}
const sent = (provider) => globalThis.sentToCalendars.filter((call) => call.provider === provider).map((call) => call.data.summary ?? call.data.subject).sort();

test('only events of the current organization reach the calendars, in both services', async () => {
  await reset();
  const { statusCode, body } = await syncNow();
  assert.deepEqual([statusCode, body.success, body.synced, body.errors, body.total], [200, true, 4, 0, 2]);
  for (const provider of ['google', 'microsoft']) {
    assert.equal(sent(provider).length, 2);
    assert.match(sent(provider).join(), /A colleague.*A soon/);
  }
  assert.doesNotMatch(JSON.stringify(globalThis.sentToCalendars), /B soon|B past|Project B/);
  assert.deepEqual(store.tables.calendar_event_mappings.map((row) => `${row.eventId} ${row.integrationId}`).sort(), ['101 ga', '101 ma', '103 ga', '103 ma']);
});

test('the other organization, chosen by the same person, gets its own events', async () => {
  await reset();
  await syncNow({}, { subOrganizationIds: [9] });
  assert.equal(sent('google').length, 1);
  assert.match(sent('google')[0], /B soon/);
});

test('past events only when asked for, and still of one organization', async () => {
  await reset();
  await syncNow({ syncScope: 'all' });
  assert.match(sent('google').join(), /A colleague.*A past.*A soon/);
  assert.equal(sent('google').length, 3);
});

test('one project: an own one, and nothing for another organization\'s', async () => {
  await reset();
  await syncNow({ projectId: 10 });
  assert.equal(sent('google').length, 1);
  await reset();
  const { statusCode, body } = await syncNow({ projectId: 90 });
  assert.deepEqual([statusCode, body.synced, globalThis.sentToCalendars.length], [200, 0, 0]);
  for (const projectId of ['90 or more', -1, { gt: 0 }]) assert.equal((await syncNow({ projectId })).statusCode, 400);
});

test('without the right to see all projects, only the projects one created', async () => {
  await reset();
  await syncNow({}, { isAdmin: false });
  assert.equal(sent('google').length, 1);
  assert.match(sent('google')[0], /A soon/);
});

test('only the person\'s own active calendars are written to', async () => {
  await reset();
  await syncNow();
  assert.deepEqual([...new Set(globalThis.sentToCalendars.map((call) => call.token))].sort(), ['token-ga', 'token-ma']);
  const synced = store.tables.calendar_integrations.filter((row) => row.lastSyncAt).map((row) => row.id).sort();
  assert.deepEqual(synced, ['ga', 'ma']);
});

test('a second sync updates the same calendar entries', async () => {
  await reset();
  await syncNow({ projectId: 10 });
  const first = store.tables.calendar_event_mappings.map((row) => row.externalEventId).sort();
  globalThis.sentToCalendars.length = 0;
  await syncNow({ projectId: 10 });
  assert.deepEqual(globalThis.sentToCalendars.map((call) => call.action), ['update', 'update']);
  assert.deepEqual(globalThis.sentToCalendars.map((call) => call.id).sort(), first);
  assert.equal(store.tables.calendar_event_mappings.length, 2);
});

test('without an organization there is no sync', async () => {
  await reset();
  for (const subOrganizationIds of [undefined, []]) assert.equal((await syncNow({}, { subOrganizationIds })).statusCode, 403);
  assert.equal(globalThis.sentToCalendars.length, 0);
});
