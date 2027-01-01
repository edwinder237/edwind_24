// Run with: node --test tests/unit/uploadedLogins.test.mjs
// The tool logins of a file, and the two other routes that give a screen people with their logins or their client.
// Here: what of a partly wrong file is saved, and that an answer names the row and the column, never the value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { inspect } from 'node:util';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { OWN_CONTEXT, twoOrganizations } from '../helpers/twoOrganizations.mjs';
import { LOGINS_PER_REQUEST } from '../../src/lib/participants/peoplePerRequest.js';

register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store); // before the routes are loaded

const load = async (name) => (await import(`../../src/pages/api/participants/${name}.js`)).default;
const [upload, check, eventPeople] = [await load('bulk-upload-credentials'), await load('check-training-recipient'), await load('fetch-event-participants-with-tools')];
const { uploadLoginsInParts } = await import('../../src/store/commands/uploadLoginsInParts.js');
const { LOGIN_COLUMNS, LOGIN_INSTRUCTIONS, REQUIRED_LOGIN_COLUMNS } = await import('../../src/lib/participants/loginFile.js');

let logged;
test.beforeEach((t) => {
  logged = [];
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...args) => { logged.push(args); });
  store = createSchemaDb(twoOrganizations());
  store.tables.toolAccesses = store.tables.toolAccesses.filter(({ participantId }) => participantId !== 'own-person');
});

/** As a browser sends it */
const send = async (route, method, { query = {}, body = {} }) => callRoute(route, method, { query, body: JSON.parse(JSON.stringify(body)), orgContext: structuredClone(OWN_CONTEXT) });
const EMAIL = 'own-person@example.test';
/** A row as the window sends it */
const row = (values = {}) => ({ email: EMAIL, externalId: '', toolId: 1861, username: 'made-up-name', accessCode: 'made-up-code', ...values });
const post = (credentials, projectId = 1301) => send(upload, 'POST', { body: { projectId, credentials } });
const loginsOf = (person = 'own-person') => store.tables.toolAccesses.filter(({ participantId }) => participantId === person);
const person = () => store.tables.participants.find(({ id }) => id === 'own-person');

test('a login is saved for the person, with what the tool\'s template says', async () => {
  const tool = store.tables.organization_tools.find(({ id }) => id === 1861);
  Object.assign(tool, { toolUrl: 'https://tool.test', toolDescription: 'For work', toolType: null });
  const { statusCode, body } = await post([row({ email: ` ${EMAIL.toUpperCase()} ` })]);
  assert.deepEqual([statusCode, body.data], [200, { skipped: [], errors: [], summary: { total: 1, created: 1, skipped: 0, failed: 0 } }]);
  const [login, ...others] = loginsOf();
  assert.equal(others.length, 0);
  const { username, accessCode, organizationToolId, isActive, toolUrl, toolDescription, toolType } = login;
  assert.deepEqual([login.tool, toolType, toolUrl, toolDescription, username, accessCode, organizationToolId, isActive],
    [tool.name, tool.name.toLowerCase(), 'https://tool.test', 'For work', 'made-up-name', 'made-up-code', 1861, true]);
});

test('by the external ID when the address is missing or nobody\'s', async () => {
  person().externalId = 'X-1';
  for (const [index, email] of ['', null, 'nobody@example.test'].entries()) {
    const { body } = await post([row({ email, externalId: ' X-1 ', username: `name-${index}` })]);
    assert.equal(body.data.summary.created, 1, String(email));
  }
  assert.equal(loginsOf().length, 3);
});

test('a partly wrong file: the right rows are saved, each other one is named with its column and without its value', async () => {
  const SECRET = 'made-up-secret';
  const WRONG = [
    [row({ username: '' }), 'The username is missing.'],
    [row({ username: '  ' }), 'The username is missing.'],
    [row({ accessCode: null }), 'The accessCode is missing.'],
    [row({ accessCode: SECRET.repeat(20) }), 'The accessCode is longer than 255 characters.'],
    [row({ username: SECRET.repeat(20) }), 'The username is longer than 255 characters.'],
    [row({ accessCode: { a: SECRET } }), 'The accessCode can\'t be read.'],
    [row({ email: [SECRET] }), 'The email can\'t be read.'],
    [row({ externalId: 5 }), 'The externalId can\'t be read.'],
    [row({ toolId: null }), 'The toolId is missing.'],
    [row({ toolId: SECRET }), 'The toolId isn\'t a number.'],
    [row({ toolId: 7001861 }), 'There is no tool with this toolId.'],
    [row({ email: `${SECRET}@example.test` }), 'Nobody in this project has this email or externalId.'],
    [row({ email: '' }), 'Nobody in this project has this email or externalId.'],
    [{}, 'The toolId is missing. The username is missing. The accessCode is missing.'],
  ];
  const { statusCode, body } = await post([row({ username: 'first' }), ...WRONG.map(([one]) => one), row({ username: 'last' })]);
  assert.equal(statusCode, 200);
  assert.deepEqual(body.data.errors, WRONG.map(([, error], index) => ({ row: index + 2, error })));
  assert.deepEqual(body.data.summary, { total: 16, created: 2, skipped: 0, failed: 14 });
  assert.deepEqual(loginsOf().map(({ username }) => username), ['first', 'last']);
  assert.ok(!inspect([body, logged], { depth: 9, maxStringLength: null }).includes(SECRET));
});

test('the same file again, or the same login twice in it: skipped, and the answer has no name of a login', async () => {
  const file = [row(), row({ username: 'other' }), row()];
  const first = (await post(file)).body;
  assert.deepEqual([first.data.summary.created, first.data.skipped.map((one) => one.row)], [2, [3]]);
  const { data } = (await post(file)).body;
  assert.deepEqual([data.summary, data.skipped.map((one) => one.row), loginsOf().length], [{ total: 3, created: 0, skipped: 3, failed: 0 }, [1, 2, 3], 2]);
  assert.ok(!JSON.stringify([first, data]).includes('made-up-name'));
  loginsOf()[0].isActive = false;
  assert.equal((await post(file)).body.data.summary.created, 1, 'one that was switched off can be added again');
});

test('only the organization\'s own people, in the project now, and its own tools that are switched on', async () => {
  const count = store.tables.toolAccesses.length;
  const enrolment = store.tables.project_participants.find(({ projectId, participantId }) => projectId === 1301 && participantId === 'own-person');
  const other = store.tables.participants.find(({ id }) => id === 'foreign-person');
  store.tables.project_participants.push({ ...enrolment, id: 9001, participantId: other.id });
  assert.equal((await post([row({ email: other.email })])).body.data.errors.length, 1, 'another organization\'s person who takes part');
  store.tables.project_participants.push({ ...enrolment, id: 9002, projectId: 1302, participantId: 'own-person-3' });
  assert.equal((await post([row({ email: 'own-person-3@example.test' })])).body.data.errors.length, 1, 'somebody of another project');
  enrolment.status = 'removed';
  assert.equal((await post([row()])).body.data.errors.length, 1, 'somebody who left');
  enrolment.status = 'active';
  const tool = store.tables.organization_tools.find(({ id }) => id === 1861);
  tool.isActive = false;
  assert.equal((await post([row()])).body.data.errors.length, 1, 'a tool that is switched off');
  Object.assign(tool, { isActive: true, sub_organizationId: 1002 });
  assert.equal((await post([row()])).body.data.errors.length, 1, 'a tool of another part of the organization');
  for (const projectId of [7001301, 99999]) assert.equal((await post([row()], projectId).catch((error) => error)).statusCode, 404);
  assert.equal(store.tables.toolAccesses.length, count);
});

test('a list that is none, is empty or is too long is refused as a whole', async () => {
  const count = store.tables.toolAccesses.length;
  for (const credentials of [undefined, null, [], 'x', {}, [row(), null], [row(), 'x'], Array(LOGINS_PER_REQUEST + 1).fill(row())]) {
    const { statusCode, body } = await post(credentials);
    assert.deepEqual([statusCode, Object.keys(body.details.fields)], [400, ['credentials']], inspect(credentials).slice(0, 40));
  }
  for (const projectId of [undefined, 'x', [1301]]) assert.equal((await send(upload, 'POST', { body: { projectId, credentials: [row()] } })).statusCode, 400);
  assert.equal(store.tables.toolAccesses.length, count);
});

test('when the saving fails, none of them is there', async () => {
  store.db.toolAccesses.createMany = async () => { throw new Error('down'); };
  await assert.rejects(async () => post([row(), row({ username: 'other' })]));
  assert.equal(loginsOf().length, 0);
});

test('the window sends a long file in parts, and a row keeps its place in the file', async () => {
  const parts = [];
  const file = Array.from({ length: 2 * LOGINS_PER_REQUEST + 1 }, (_, index) => ({ index }));
  const answer = (part) => ({ errors: [{ row: 1, error: 'e' }], skipped: [{ row: 2, reason: 'r' }], summary: { total: part.length, created: part.length - 2, skipped: 1, failed: 1 } });
  const all = await uploadLoginsInParts(file, async (part) => { parts.push(part.length); return answer(part); });
  assert.deepEqual(parts, [500, 500, 1]);
  assert.deepEqual([all.stopped, all.errors.map((one) => one.row), all.skipped.map((one) => one.row)], [null, [1, 501, 1001], [2, 502, 1002]]);
  assert.deepEqual(all.summary, { total: 1001, created: 995, skipped: 3, failed: 3 });

  let sent = 0;
  const refused = { error: 'Your session has ended', code: 'UNAUTHORIZED' };
  const half = await uploadLoginsInParts(file, async (part) => { sent += 1; if (sent === 2) throw refused; return answer(part); });
  assert.deepEqual([sent, half.summary.created, half.errors.length], [2, 498, 1], 'the rest isn\'t sent');
  assert.match(half.stopped, /^The upload stopped after 500 of 1001 logins\. Your session has ended/);
  const down = await uploadLoginsInParts(file, async () => { throw 'Network error occurred'; });
  assert.match(down.stopped, /after 0 of 1001 logins\. Please try again in a moment\./);
});

test('who has this address, for the window that adds people', async () => {
  const ask = async (email, projectId = 1301) => send(check, 'POST', { body: { projectId, email } });
  const { statusCode, body } = await ask(` ${EMAIL.toUpperCase()}`);
  assert.deepEqual([statusCode, body], [200, { success: true, participant: { trainingRecipientId: 1101, training_recipient: { name: 'Own recipient' } } }]);
  // A client of another organization isn't named
  store.tables.participants.find(({ id }) => id === 'own-person').trainingRecipientId = store.tables.training_recipients.find(({ id }) => id > 7000000).id;
  assert.deepEqual((await ask(EMAIL)).body, { success: true, participant: { trainingRecipientId: null, training_recipient: null } });
  const other = store.tables.participants.find(({ id }) => id === 'foreign-person');
  for (const email of [other.email, 'nobody@example.test']) assert.deepEqual((await ask(email)).body, { success: true, participant: null });
  for (const email of [undefined, '', '  ', [EMAIL], { contains: '@' }]) {
    const refused = await ask(email);
    assert.deepEqual([refused.statusCode, Object.keys(refused.body.details.fields)], [400, ['email']], inspect(email));
  }
  for (const projectId of [null, 'x', [1301]]) assert.equal((await ask(EMAIL, projectId)).statusCode, 400, inspect(projectId));
  for (const projectId of [7001301, 999]) assert.equal((await ask(EMAIL, projectId).catch((error) => error)).statusCode, 404);
});

test('the people of an event with their logins: the event by its number, and only an own one', async () => {
  const ask = async (eventId) => send(eventPeople, 'POST', { body: { eventId } });
  for (const eventId of [1951, '1951']) assert.equal((await ask(eventId)).statusCode, 200);
  for (const eventId of [undefined, null, '', '1951x', [1951], { gt: 0 }]) assert.equal((await ask(eventId)).statusCode, 400, inspect(eventId));
  assert.equal((await ask(7001951).catch((error) => error)).statusCode, 404);
});

test('the instructions in the file say what the window asks for: a row needs an email', () => {
  const columns = (start) => LOGIN_INSTRUCTIONS.find((line) => line.startsWith(start)).split(': ')[1].split(', ');
  assert.deepEqual(columns('Required columns'), ['email', 'toolId', 'username', 'accessCode']);
  assert.deepEqual(columns('Required columns'), REQUIRED_LOGIN_COLUMNS);
  assert.deepEqual(columns('Reference columns'), ['externalId', 'firstName', 'lastName']);
  assert.deepEqual(REQUIRED_LOGIN_COLUMNS.filter((column) => !LOGIN_COLUMNS.includes(column)), [], 'the template has them all');
  const notes = LOGIN_INSTRUCTIONS.filter((line) => line.startsWith('- '));
  assert.ok(notes.some((line) => /Every row needs an email/.test(line)));
  assert.deepEqual(notes.filter((line) => /externalId/.test(line)), [], 'nothing is matched by it');
});

test('a part over the limit of a request: that it is too large, and not to try again in a moment', async () => {
  const { stopped } = await uploadLoginsInParts([{}], async () => { throw 'Body exceeded 1mb limit'; });
  assert.match(stopped, /too large to send: look for a very long value/);
  assert.doesNotMatch(stopped, /in a moment/);
  const lost = await uploadLoginsInParts([{}], async () => { throw 'Network error occurred'; });
  assert.match(lost.stopped, /in a moment/);
});
