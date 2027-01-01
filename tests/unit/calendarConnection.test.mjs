// Run with: node --test tests/unit/calendarConnection.test.mjs
// Connecting somebody's own calendar, and disconnecting it. Who starts a connection gets to Google or Microsoft, and
// from there back to their page, whatever comes along. What the two answer is made up here; nobody is asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { google } from 'googleapis';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.CALENDAR_TOKEN_ENCRYPTION_KEY = '0'.repeat(64); // for these tests only
for (const name of ['MICROSOFT_CALENDAR_CLIENT_ID', 'MICROSOFT_CALENDAR_CLIENT_SECRET']) delete process.env[name];
Object.assign(process.env, { GOOGLE_CALENDAR_CLIENT_ID: 'made-up', GOOGLE_CALENDAR_REDIRECT_URI: 'https://example.test/back' });
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

let store;
let said;
useAsSharedClient(() => store);
test.beforeEach((t) => {
  said = [];
  for (const how of ['warn', 'error', 'log']) t.mock.method(console, how, (...all) => said.push(JSON.stringify(all)));
  store = createSchemaDb({
    user: [{ id: 'u-a', workos_user_id: 'user_a', firstName: 'Signed', lastName: 'In', email: 'a@example.test' }, { id: 'u-b', workos_user_id: 'user_b', firstName: 'Some', lastName: 'Body', email: 'b@example.test' }],
    calendar_integrations: [{ id: 31, userId: 'u-a', provider: 'google', isActive: true, accessToken: 'x', refreshToken: 'x', lastSyncError: 'invalid_grant' }, { id: 39, userId: 'u-b', provider: 'google', isActive: true, accessToken: 'x', refreshToken: 'x' }],
    calendar_event_mappings: [{ id: 1, integrationId: 31, eventId: 101, externalEventId: 'e1' }, { id: 2, integrationId: 39, eventId: 101, externalEventId: 'e2' }],
  });
});

const PAGE = '/apps/profiles/user/integrations';
const PROVIDERS = ['google', 'microsoft'];
const orgContext = { subOrganizationIds: [1], userId: 'user_a', organizationId: 'org-a', permissions: [] };
const load = async (path) => (await import(new URL(`../../src/pages/api/calendar-integrations/${path}.js`, import.meta.url).href)).default;

test('a calendar is disconnected by who connected it', async () => {
  const at = async (id) => { const { statusCode, body } = await callRoute(await load('[id]/disconnect'), 'POST', { orgContext, query: { id } }); return [statusCode, body.error ?? body.success, store.tables.calendar_integrations.map((row) => row.isActive), store.tables.calendar_event_mappings.length]; };
  const as = [[true, true], 2];
  assert.deepEqual(await at('x'), [400, "The number of the calendar connection isn't a number", ...as]);
  for (const id of ['39', '99']) assert.deepEqual(await at(id), [404, 'Integration not found', ...as], id);
  assert.deepEqual(await at('31'), [200, true, [false, true], 1]);
  store.tables.user.length = 0;
  assert.deepEqual((await at('39')).slice(0, 2), [404, 'User not found']);
});

test('a calendar that can\'t be disconnected just now isn\'t said to be gone', async (t) => {
  t.mock.method(store.db.calendar_integrations, 'findFirst', async () => { throw new Error('the database is away'); });
  await assert.rejects(callRoute(await load('[id]/disconnect'), 'POST', { orgContext, query: { id: '31' } }), /the database is away/);
});

const visit = async (path, { query = {}, cookie } = {}) => callRoute(await load(path), 'GET', { orgContext, query, headers: cookie ? { cookie } : {} });

test('connecting a calendar leads to its provider, or back to the page, never to a text', async () => {
  const { statusCode, headers } = await visit('google/connect');
  assert.deepEqual([statusCode, new URL(headers.Location).hostname], [302, 'accounts.google.com']);
  // The settings of Microsoft's calendar aren't there
  assert.deepEqual([(await visit('microsoft/connect')).statusCode, (await visit('microsoft/connect')).headers.Location], [302, `${PAGE}?error=microsoft_failed`]);
  store.tables.user.length = 0;
  for (const provider of PROVIDERS) assert.equal((await visit(`${provider}/connect`)).headers.Location, `${PAGE}?error=${provider}_failed`);
});

test('whatever comes back with somebody, they get to their page', async () => {
  for (const provider of PROVIDERS) {
    const back = async (query) => { const { statusCode, headers } = await visit(`${provider}/callback`, { query }); assert.equal(statusCode, 302, JSON.stringify(query)); return headers.Location; };
    assert.equal(await back({}), `${PAGE}?error=missing_params`);
    assert.equal(await back({ error: 'access_denied' }), `${PAGE}?error=${provider}_denied`);
    for (const query of [{ code: 'secret-code', state: 'secret-state' }, { code: ['secret-code', 'b'], state: ['secret-state'], scope: 'x', authuser: '0', prompt: 'consent' }, { code: 'secret-code', state: 's'.repeat(200_000) }]) assert.equal(await back(query), `${PAGE}?error=invalid_state`);
    assert.match(said.join('\n'), /state: too long/, `${provider}: the log says what differs`);
    assert.doesNotMatch(said.splice(0).join('\n'), /secret-/, 'neither the code nor the state is in a log');
  }
});

/** Google's part: a code gives the tokens of its person, and a token the address of its person. Both take a moment */
function asGoogle(t) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  t.mock.method(google.auth.OAuth2.prototype, 'getToken', async (code) => { await wait(code === 'a' ? 5 : 15); return { tokens: { access_token: `token-${code}`, refresh_token: `long-${code}`, expiry_date: 1 } }; });
  t.mock.method(google.auth.OAuth2.prototype, 'request', async function request() { await wait(30); return { status: 200, headers: {}, data: { email: `${this.credentials.access_token}@example.test` } }; });
}

test('a connection is saved for the one who started it, with what Google sends along', async (t) => {
  asGoogle(t);
  const { headers } = await visit('google/connect', { query: { returnUrl: '/projects' } });
  const query = { code: 'a', state: new URL(headers.Location).searchParams.get('state'), scope: 'email', authuser: '0', prompt: 'consent' };
  const [cookie] = [headers['Set-Cookie']].flat()[0].split(';');
  const before = structuredClone(store.tables.calendar_integrations);
  assert.equal((await visit('google/callback', { query })).headers.Location, `${PAGE}?error=invalid_state`, 'from another browser');
  assert.deepEqual(store.tables.calendar_integrations, before);
  assert.equal((await visit('google/callback', { query, cookie })).headers.Location, '/projects?success=google_connected');
  const [own, other] = store.tables.calendar_integrations;
  assert.deepEqual([own.userId, own.providerEmail, own.isActive, own.lastSyncError, other], ['u-a', 'token-a@example.test', true, null, before[1]]);
});

test('two people who connect at the same moment each get their own', async (t) => {
  asGoogle(t);
  const { exchangeCodeForTokens } = await import('../../src/lib/calendar/googleCalendarService.js');
  const got = await Promise.all(['a', 'b'].map((code) => exchangeCodeForTokens(code)));
  assert.deepEqual(got.map((one) => [one.access_token, one.refresh_token, one.email]), [['token-a', 'long-a', 'token-a@example.test'], ['token-b', 'long-b', 'token-b@example.test']]);
});
