// Run with: node --test tests/unit/toolAccessFields.test.mjs
// The two routes of a participant's login for a tool say what they accept.
// Here: what the window really sends is saved, a refusal names the field, and no value is in an answer or in the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { inspect } from 'node:util';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
let logged;
test.beforeEach((t) => {
  logged = [];
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...args) => { logged.push(args); });
  store = createSchemaDb(twoOrganizations());
});

const API = new URL('../../src/pages/api/participants/[participantId]/', import.meta.url);
const { default: list } = await import(new URL('tool-access.js', API));
const { default: one } = await import(new URL('tool-access/[toolAccessId].js', API));
const PERSON = { participantId: 'own-person' };
const LOGIN = { ...PERSON, toolAccessId: '1862' };
/** As a browser sends it */
const send = (route, method, query, body = {}) => callRoute(route, method, { query, body: JSON.parse(JSON.stringify(body)), orgContext: structuredClone(OWN_CONTEXT) });
const saved = () => store.tables.toolAccesses.find(({ id }) => id === 1862);

// As the window sends it, with a tool of its own and with one from the list
const WINDOW = { tool: 'Made-up tool', toolType: '', toolUrl: '', toolDescription: '', username: 'made-up-name', accessCode: 'made-up-code', organizationToolId: null };

test('a login is added as the window sends it, and is in the list', async () => {
  const { statusCode, body: { toolAccess } } = await send(list, 'POST', PERSON, WINDOW);
  const { tool, toolType, toolUrl, toolDescription, username, accessCode, organizationToolId, isActive } = toolAccess;
  assert.deepEqual([statusCode, tool, toolType, toolUrl, toolDescription, username, accessCode, organizationToolId, isActive],
    [201, 'Made-up tool', 'made-up tool', null, null, 'made-up-name', 'made-up-code', null, true]);
  const { body } = await send(list, 'GET', PERSON);
  assert.ok(body.some(({ id }) => id === toolAccess.id));
  assert.equal((await send(list, 'POST', PERSON, WINDOW)).statusCode, 409, 'the same one twice');
});

test('a login is changed; what isn\'t sent or can\'t be empty stays', async () => {
  assert.equal((await send(one, 'PUT', LOGIN, { ...WINDOW, toolUrl: 'https://tool.test/a' })).statusCode, 200);
  assert.deepEqual([saved().tool, saved().toolUrl, saved().accessCode, saved().isActive], ['Made-up tool', 'https://tool.test/a', 'made-up-code', true]);
  const { tool, username, accessCode } = WINDOW;
  for (const isActive of [undefined, null, '']) {
    assert.equal((await send(one, 'PUT', LOGIN, { tool, username, accessCode, isActive })).statusCode, 200);
    assert.deepEqual([saved().toolUrl, saved().isActive], ['https://tool.test/a', true]);
  }
  assert.equal((await send(one, 'PUT', LOGIN, { tool, username, accessCode, isActive: false })).statusCode, 200);
  assert.equal(saved().isActive, false);
});

test('a text that was saved longer than today\'s limit can be saved again', async () => {
  for (const [name, length] of [['toolDescription', 20_000], ['accessCode', 300], ['username', 300], ['tool', 200]]) {
    saved()[name] = 'x'.repeat(length);
    const { toolUrl, toolDescription, tool, username, accessCode } = saved();
    assert.equal((await send(one, 'PUT', LOGIN, { ...WINDOW, toolUrl, toolDescription, tool, username, accessCode })).statusCode, 200, name);
    const before = structuredClone(saved());
    assert.equal((await send(one, 'PUT', LOGIN, { ...WINDOW, toolUrl, toolDescription, tool, username, accessCode, [name]: 'y'.repeat(length) })).statusCode, 400, name);
    assert.deepEqual(saved(), before);
  }
});

test('a wrong field is refused with its name; its value is nowhere, and nothing is written', async () => {
  const before = structuredClone(store.tables.toolAccesses);
  const SECRET = 'made-up-secret';
  const WRONG = [{ a: SECRET }, [SECRET], `${SECRET}\0`, SECRET.repeat(9000)];
  for (const [route, method, query] of [[list, 'POST', PERSON], [one, 'PUT', LOGIN]]) {
    for (const [name, values] of Object.entries({ tool: WRONG, username: WRONG, accessCode: WRONG, toolType: WRONG, toolUrl: WRONG, toolDescription: WRONG, organizationToolId: [SECRET, [1], 0, 2 ** 31], ...(route === one && { isActive: [SECRET, 1] }) })) {
      for (const value of values) {
        const { statusCode, body } = await send(route, method, query, { ...WINDOW, [name]: value });
        assert.deepEqual([statusCode, Object.keys(body.details?.fields ?? {})], [400, [name]], `${method} ${name} ${inspect(value).slice(0, 40)}`);
        assert.ok(!JSON.stringify(body).includes(SECRET));
      }
    }
    for (const name of ['tool', 'username', 'accessCode']) {
      for (const value of [undefined, null, '']) {
        const { statusCode, body } = await send(route, method, query, { ...WINDOW, [name]: value });
        assert.match(`${statusCode} ${body.details.fields[name]}`, /^400 The (tool|username|access code) is missing$/);
      }
    }
    for (const toolUrl of [`javascript:${SECRET}`, SECRET]) {
      const { statusCode, body } = await send(route, method, query, { ...WINDOW, toolUrl });
      assert.deepEqual([statusCode, body.error], [400, 'Invalid toolUrl']);
    }
  }
  for (const [route, method, query] of [[one, 'PUT', { ...LOGIN, toolAccessId: '1862x' }], [one, 'DELETE', { ...LOGIN, toolAccessId: '1862x' }], [one, 'DELETE', { ...LOGIN, participantId: ['own-person'] }], [list, 'GET', { participantId: '../own-person' }], [list, 'GET', {}]]) {
    assert.equal((await send(route, method, query, WINDOW)).statusCode, 400, `${method} ${inspect(query)}`);
  }
  assert.deepEqual(store.tables.toolAccesses, before);
  assert.ok(!inspect(logged, { depth: 9, maxStringLength: null }).includes(SECRET));
});

test('when the database refuses, the log and the answer have no value either', async () => {
  for (const [route, method, query, action] of [[list, 'POST', PERSON, 'create'], [one, 'PUT', LOGIN, 'update']]) {
    store.db.toolAccesses[action] = async ({ data }) => { throw new Error(`Invalid invocation: ${JSON.stringify(data)}`); };
    const answer = await send(route, method, query, WINDOW).catch((error) => error);
    const { logFailure } = await import('../../src/lib/errors/errorLog.js');
    if (answer instanceof Error) logFailure('A route failed', answer, { method, url: '/' });
    assert.ok(logged.length > 0);
    assert.ok(!inspect(logged, { depth: 9 }).includes('made-up-code'), inspect(logged, { depth: 9 }));
    logged = [];
  }
});
