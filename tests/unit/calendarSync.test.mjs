// Run with: node --test tests/unit/calendarSync.test.mjs
// "Sync now", from the request to the calendars: the real route and sync service, on a database of
// two organizations. The Google and Microsoft services are stand-ins that keep what they are sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
export const deleteEvent = async (token, id) => { globalThis.sentToCalendars.push({ provider: '${provider}', action: 'delete', token, id }); };
export const refreshAccessToken = never;`)}`;
const hook = `
const services = ${JSON.stringify({ google: service('google'), microsoft: service('microsoft') })};
export async function resolve(specifier, context, next) {
  const found = /\\/(google|microsoft)CalendarService(\\.js)?$/.exec(specifier);
  return found ? { url: services[found[1]], format: 'module', shortCircuit: true } : next(specifier, context);
}`;
register('../helpers/routeLoader.mjs', import.meta.url);
register(`data:text/javascript,${encodeURIComponent(hook)}`);

process.env.CALENDAR_TOKEN_ENCRYPTION_KEY = '0'.repeat(64); // for the made-up tokens below
for (const name of ['STRIPE_SECRET_KEY', 'WORKOS_API_KEY']) process.env[name] = 'made-up'; // the event routes load these services
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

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
  for (const syncScope of ['past', { all: true }]) assert.equal((await syncNow({ syncScope })).statusCode, 400);
  // The button of the calendars page has no project
  for (const projectId of [undefined, null, '']) assert.equal((await syncNow({ projectId, syncScope: 'future' })).body.total, 2);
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

// ---------- an event's course and room

async function resetWithNames() {
  await reset();
  store.tables.courses.push({ id: 59, title: 'Course B', sub_organizationId: 9 });
  store.tables.training_recipients = [{ id: 1, name: 'Recipient A', sub_organizationId: 2 }, { id: 9, name: 'Recipient B', sub_organizationId: 9 }];
  store.tables.rooms.push({ id: 6, name: 'Room A', location: 'Floor A', trainingRecipientId: 1 }, { id: 69, name: 'Room B', location: 'Floor B', trainingRecipientId: 9 });
  Object.assign(store.tables.events.find((row) => row.id === 101), { courseId: 5, roomId: 6 });
  Object.assign(store.tables.events.find((row) => row.id === 103), { courseId: 59, roomId: 69 }); // from before links were checked
}
const entryOf = (title) => JSON.stringify(globalThis.sentToCalendars.filter((call) => JSON.stringify(call.data).includes(title)).map((call) => call.data));

test('the own course and room are in the calendar entry, another organization\'s are left out', async () => {
  await resetWithNames();
  await syncNow();
  assert.match(entryOf('A soon'), /Course A.*Room A/);
  assert.match(entryOf('A colleague'), /Colleague project A/);
  assert.doesNotMatch(JSON.stringify(globalThis.sentToCalendars), /Course B|Room B|Floor B/);
});

test('one saved event: the same, and nothing for another organization\'s event', async () => {
  const { syncEventToCalendars } = await import('../../src/lib/calendar/calendarSyncService.js');
  const save = async (id, options) => {
    await resetWithNames();
    const { error } = console;
    console.error = () => {};
    await syncEventToCalendars(id, 'create', 'u-a', options).finally(() => { console.error = error; });
    return globalThis.sentToCalendars.length;
  };
  assert.equal(await save(101, { subOrganizationIds: [1, 2] }), 2);
  assert.match(entryOf('A soon'), /Course A.*Room A/);
  assert.equal(await save(103, { subOrganizationIds: [1, 2] }), 2);
  assert.doesNotMatch(JSON.stringify(globalThis.sentToCalendars), /Course B|Room B|Floor B/);
  assert.equal(await save(901, { subOrganizationIds: [1, 2] }), 0);
  assert.equal(await save(104, { subOrganizationIds: [1, 2] }), 0, 'its project is completed');
  assert.equal(await save(101, undefined), 0);
});

test('an event that is created, changed, copied and deleted reaches the calendars each time', async () => {
  await resetWithNames();
  const save = async (path, method, request) => {
    globalThis.sentToCalendars.length = 0;
    const route = (await import(`../../src/pages/api/${path}.js`)).default;
    const { statusCode, body } = await callRoute(route, method, { ...request, orgContext: { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1, 2], isAdmin: true, permissions: [] } });
    assert.deepEqual([statusCode, body.calendarSyncTriggered], [200, true], JSON.stringify(body));
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate); // the sync goes on after the answer
    return globalThis.sentToCalendars.map(({ provider, action, data }) => `${provider} ${action} ${data?.summary ?? data?.subject ?? ''}`.trim()).sort();
  };
  const times = { start: inDays(6).toISOString(), end: inDays(6.1).toISOString() };
  assert.deepEqual(await save('calendar/db-create-event', 'POST', { body: { projectId: 10, newEvent: { title: 'New', allDay: false, courseId: 5, roomId: 6, ...times } } }), ['google create New', 'microsoft create New']);
  assert.match(entryOf('New'), /Course A.*Room A/);
  const { id } = store.tables.events.find((row) => row.title === 'New');
  assert.deepEqual(await save('calendar/db-update-event', 'POST', { body: { eventId: id, event: { title: 'Renamed' } } }), ['google update Renamed', 'microsoft update Renamed']);
  // A copy goes the same way as a new session: into the person's own calendars, with nobody invited
  assert.deepEqual(await save('events/duplicate', 'POST', { body: { eventId: id, ...times } }), ['google create Renamed', 'microsoft create Renamed']);
  assert.ok(globalThis.sentToCalendars.every(({ data }) => !data.attendees), 'nobody is invited');
  // The database removes the links to the calendars together with the event
  const { delete: remove } = store.db.events;
  store.db.events.delete = async (args) => {
    store.tables.calendar_event_mappings = store.tables.calendar_event_mappings.filter((row) => row.eventId !== args.where.id);
    return remove(args);
  };
  assert.deepEqual(await save('calendar/db-delete-event', 'POST', { body: { eventId: id } }), ['google delete', 'microsoft delete']);
});

test('a session is for a calendar only when one of the person\'s own is connected and works', async () => {
  const duplicate = (await import('../../src/pages/api/events/duplicate.js')).default;
  const copy = async (calendars) => {
    await reset();
    store.tables.calendar_integrations = calendars.map((one, i) => ({ id: `c${i}`, userId: 'u-a', provider: 'google', isActive: true, lastSyncError: null, ...one }));
    const { statusCode, body } = await callRoute(duplicate, 'POST', { body: { eventId: 101, start: inDays(6).toISOString(), end: inDays(6.1).toISOString() }, orgContext: { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1, 2], isAdmin: true, permissions: [] } });
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate);
    assert.equal(statusCode, 200);
    return body.calendarSyncTriggered;
  };
  const refused = { lastSyncError: 'Token refresh failed: invalid_grant' };
  assert.equal(await copy([]), false, 'none');
  assert.equal(await copy([{ isActive: false }]), false, 'switched off');
  assert.equal(await copy([refused]), false, 'has to be connected again');
  assert.equal(await copy([{ userId: 'u-b' }]), false, 'somebody else\'s');
  assert.equal(await copy([refused, { provider: 'microsoft', lastSyncError: 'Too many requests' }]), true, 'the other one works');
});

test('a project with an older status: a session goes when somebody changes it or presses "Sync now", and never by itself', async () => {
  await reset();
  Object.assign(store.tables.projects[0], { projectStatus: 'started', cuid: 'ten' });
  store.tables.events.push(event(105, 10, 'A later', 6));
  const ask = async (path, method, request) => {
    globalThis.sentToCalendars.length = 0;
    const route = (await import(`../../src/pages/api/${path}.js`)).default;
    const { statusCode, body } = await callRoute(route, method, { ...request, orgContext: { userId: 'user_a', organizationId: 'org-a', subOrganizationIds: [1, 2], isAdmin: true, permissions: [] } });
    assert.equal(statusCode, 200, `${path}: ${JSON.stringify(body)}`);
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate);
    return sent('google');
  };
  for (const [path, method, request] of [
    ['projects/fetchProjects', 'GET', {}], ['projects/updateProject', 'PUT', { body: { id: 10, title: 'Renamed' } }],
    ['projects/update-status', 'PUT', { body: { projectId: 10, status: 'planning' } }], ['calendar-integrations/index', 'GET', {}]
  ]) assert.deepEqual(await ask(path, method, request), [], path);
  store.tables.projects[0].projectStatus = 'started';
  const changed = await ask('calendar/db-update-event', 'POST', { body: { eventId: 101, event: { title: 'A moved' } } });
  assert.equal(changed.length, 1, 'only that session');
  assert.match(changed[0], /A moved/);
  await syncNow();
  assert.match(sent('google').join(), /A colleague.*A later.*A moved/);

  // And nothing else in the app starts a sync of all sessions
  const starts = readdirSync(new URL('../../src/', import.meta.url), { recursive: true }).filter((file) => file.endsWith('.js') && /\bsyncAllProjectEvents\(/.test(readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')));
  assert.deepEqual(starts.sort(), ['lib/calendar/calendarSyncService.js', 'pages/api/calendar-integrations/sync.js']);
});

test('"Sync now" says why when nothing was sent', async () => {
  const says = async (body, context) => {
    const { statusCode, body: { success, message, synced } } = await syncNow(body, context);
    assert.deepEqual([statusCode, success], [200, true]);
    return [message, synced];
  };
  await reset();
  assert.deepEqual(await says(), ['Synced 4 upcoming events', 4]);
  assert.deepEqual(await says({ syncScope: 'all' }), ['Synced 6 events', 6]);
  assert.deepEqual(await says({ projectId: 12 }), ['Nothing was sent: the upcoming sessions are in projects that are on hold, completed, cancelled or archived', 0]);
  assert.deepEqual(await says({ projectId: 12, syncScope: 'all' }), ['Nothing was sent: the sessions are in projects that are on hold, completed, cancelled or archived', 0]);
  // Neither a past one, nor one of another organization, nor a colleague's that this person may not see
  store.tables.events = store.tables.events.filter(({ id }) => id !== 104);
  assert.deepEqual(await says({ projectId: 12 }), ['Nothing was sent: there are no upcoming sessions', 0]);
  store.tables.projects.forEach((project) => { project.projectStatus = 'completed'; });
  store.tables.events = [event(102, 10, 'A past', -5), event(103, 11, 'A colleague'), event(901, 90, 'B soon')];
  assert.deepEqual(await says({}, { isAdmin: false }), ['Nothing was sent: there are no upcoming sessions', 0]);
  assert.match((await says())[0], /on hold, completed/);
});

test('without an organization there is no sync', async () => {
  await reset();
  for (const subOrganizationIds of [undefined, []]) assert.equal((await syncNow({}, { subOrganizationIds })).statusCode, 403);
  assert.equal(globalThis.sentToCalendars.length, 0);
});
