// Run with: node --test tests/unit/accepts.test.mjs
// A route says what it accepts, and gets only that, checked (src/lib/api/accepts.js). Through the real
// createHandler, so behind the scope checks, and through the two places where the screens read a refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);
// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
globalThis.fetch = async (url) => { throw new Error(`no test reaches the network: ${url}`); };
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
useAsSharedClient(() => createSchemaDb({ user: [] }));

const { LONG, STAYS, anyRecord, day, formOf, foundIn, id, key, listOf, number, oneOf, optional, orNone, orStays, readFields, readRequest, recordOf, text, trimmed, yesNo } = await import('../../src/lib/api/accepts.js');
const { createHandler } = await import('../../src/lib/api/createHandler.js');

const logged = [];
test.beforeEach((t) => {
  logged.length = 0;
  for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, (...line) => logged.push([name, ...line]));
});
const warned = () => logged.filter(([name]) => name === 'warn').map(([, ...line]) => line);

/** What the route got, or what was answered in its place */
async function ask(accepts, { method = 'PUT', query = {}, body = {}, url = '/api/rooms/7', scope = 'public', handler } = {}) {
  let got = null;
  const res = makeRes();
  const route = createHandler({ scope, accepts: { [method]: accepts }, [method]: handler ?? ((req, answer) => { got = { query: { ...req.query }, body: { ...req.body } }; answer.status(200).json({}); }) });
  await route({ method, url, query, body, headers: {}, cookies: {} }, res);
  return { status: res.statusCode, answer: res.body, got };
}
const read = async (kind, value) => {
  const { status, answer, got } = await ask({ body: { field: kind } }, { body: { field: value } });
  return status === 200 ? { is: got.body.field } : { says: answer.error };
};

const KINDS = {
  'id': [id('It'), [[7, 7], ['7', 7], ['007', 7], [2 ** 31 - 1, 2 ** 31 - 1]],
    { 'It isn\'t a number': ['7x', 0, -1, 1.5, true, [7], {}, ' ', '1e3'], 'It is too large': [2 ** 31, '2147483648'] }],
  'key': [key('It'), [['a1b2-c3_D', 'a1b2-c3_D'], ['x'.repeat(64), 'x'.repeat(64)]], { 'It can\'t be read': ['../a', 'a b', 'a\n', 'x'.repeat(65), 7, ['a'], { id: 'a' }] }],
  'found in a record': [foundIn(key('It'), (sent) => sent?.one?.id ?? sent), [[{ one: { id: 'a' } }, 'a'], ['a', 'a']], { 'It can\'t be read': [{ one: {} }, { two: { id: 'a' } }, [], { one: { id: 7 } }] }],
  'number': [number('It'), [[12, 12], ['12', 12], [0, 0], ['0', 0], ['-1.5', -1.5], ['012', 12]],
    { 'It isn\'t a number': ['12x', '1e3', '  ', ' 12', true, [12], {}, '0x10', 'Infinity', '٣'], 'It is too large': [1e12, '99999999999', 2 ** 31, JSON.parse('1e999')], 'It is too small': [-1e12] }],
  'whole number, 1 to 100': [number('It', { min: 1, max: 100, whole: true }), [[1, 1], ['100', 100], [7.9, 7]], { 'It is lower than 1': [0, '-3'], 'It is higher than 100': [101, 100.5], 'It is too large': [1e12] }],
  'text': [text('It'), [['a', 'a'], [' a ', ' a '], ['0', '0'], ['x'.repeat(10000), 'x'.repeat(10000)]],
    { 'It can\'t be read': [7, true, ['a'], {}, 'a\0b', '😀'.slice(0, 1), `${'😀'.slice(1)} half`], 'It is longer than 10000 characters': ['x'.repeat(10001)] }],
  'trimmed': [trimmed(text('It', { max: 5 })), [[' a b ', 'a b'], ['a', 'a']], { 'It is missing': [' ', '\n\t'], 'It can\'t be read': [7], 'It is longer than 5 characters': ['a     '] }],
  'long text': [text('It', { max: LONG }), [['x'.repeat(100000), 'x'.repeat(100000)]], { 'It is longer than 100000 characters': ['x'.repeat(100001)] }],
  'one of a few': [oneOf('It', ['Low', 'High']), [['Low', 'Low'], ['High', 'High']], { 'It isn\'t one of: Low, High': ['low', ' Low', 'Low, High', 1, true, ['Low'], {}] }],
  'yes or no': [yesNo('It'), [[true, true], [false, false], ['true', true], ['false', false]], { 'It isn\'t a yes or a no': ['yes', 1, 0, 'TRUE', [], {}] }],
  'day': [day('It'), [['2026-12-31', new Date('2026-12-31')], ['2026-12-31T10:00:00.000Z', new Date('2026-12-31T10:00:00Z')], ['2026-12-31T10:00+02:00', new Date('2026-12-31T08:00:00Z')], ['2028-02-29', new Date('2028-02-29')]],
    { 'It can\'t be read': ['soon', '2027-02-29', '2027-02-30T10:00:00Z', '2027-13-01', '2027-1-4', '2026-12-31T10:00', '0202-01-01', '1999-12-31', '2100-01-01', 5, true, {}] }],
  'day of any year': [day('It', { anyYear: true }), [['0002-01-01', new Date('0002-01-01')], ['9999-12-31', new Date('9999-12-31')]], { 'It can\'t be read': ['0000-01-01', '12027-01-01', '0202-02-30'] }],
  'list': [listOf('It', id('a number in it')), [[[], []], [['3', 4], [3, 4]], [Array(500).fill(1), Array(500).fill(1)]],
    { 'It can\'t be read': ['3', { 0: 3 }, 3, true], 'It has more than 500 in it': [Array(501).fill(1)], 'It can\'t be read: a number in it isn\'t a number': [[3, 'x']], 'It can\'t be read: a number in it is missing': [[3, null], ['']] }],
  'list in an address': [listOf('It', id('a number in it'), { inAddress: true }), [['3', [3]], [['3', '4'], [3, 4]], [['', '4'], [4]], [[], []]], { 'It can\'t be read: a number in it isn\'t a number': ['x', ['3', 'x']], 'It has more than 500 in it': [Array(501).fill('1')] }],
  'list with something in it': [listOf('It', id('a number in it'), { filled: true }), [[[3], [3]]], { 'It is empty': [[]] }],
  'form': [formOf('It', { id: id('The number'), name: trimmed(text('The name')), note: optional(text('The note')) }), [[{ id: '3', name: ' a ' }, { id: 3, name: 'a' }]],
    { 'It can\'t be read': ['a', [], 7], 'The number is missing. The name is missing': [{}, { id: null, name: ' ' }], 'The note can\'t be read': [{ id: 3, name: 'a', note: 7 }] }],
  'list of records': [listOf('It', recordOf('one of it', { id: id('its number'), name: optional(text('its name')) })), [[[{ id: '3' }, { id: 4, name: '' }], [{ id: 3 }, { id: 4, name: null }]]],
    { 'It can\'t be read: one of it can\'t be read: its number is missing': [[{ id: 3 }, {}]], 'It can\'t be read: one of it can\'t be read': [[3], [[1]]] }],
  'record': [recordOf('It', { id: id('its number') }), [[{ id: 3 }, { id: 3 }]], { 'It can\'t be read': ['x', 3, [], [{ id: 3 }]], 'It can\'t be read: its number isn\'t a number': [{ id: 'x' }] }],
  // `{"a":""}` is eight characters
  'record with any fields': [anyRecord('It', { max: 20 }), [[{}, {}], [{ a: [null, { b: 1 }] }, { a: [null, { b: 1 }] }], [{ a: '\\u0000 é 😀' }, { a: '\\u0000 é 😀' }], [{ a: '\\ud83d\\' }, { a: '\\ud83d\\' }], [{ a: 'x'.repeat(12) }, { a: 'x'.repeat(12) }]],
    { 'It can\'t be read': ['x', 3, true, [], [{ a: 1 }], { a: '\0' }, { a: '\\\0' }, { '\0': 1 }, { a: ['😀'.slice(0, 1)] }, { a: '😀'.slice(1) }], 'It is longer than 20 characters': [{ a: 'x'.repeat(13) }] }],
};
for (const [name, [kind, fits, refused]] of Object.entries(KINDS)) {
  test(`${name}: what it takes, as what, and what it refuses with which words`, async () => {
    for (const [sent, is] of fits) assert.deepEqual(await read(kind, sent), { is }, JSON.stringify(sent).slice(0, 60));
    for (const [says, values] of Object.entries(refused)) for (const value of values) assert.deepEqual(await read(kind, value), { says }, JSON.stringify(value).slice(0, 60));
    for (const nothing of [undefined, null, '']) assert.deepEqual(await read(kind, nothing), { says: 'It is missing' }, String(nothing));
  });
}

test('a list in the address, as axios writes it: with brackets behind its name', async () => {
  const query = { courses: optional(listOf('The courses', id('a course'), { inAddress: true }), { empty: [] }), name: optional(text('The name')) };
  for (const [sent, read] of [[{ 'courses[]': ['3', '4'] }, { courses: [3, 4] }], [{ 'courses[]': '3' }, { courses: [3] }], [{ courses: '3' }, { courses: [3] }], [{ 'courses[]': '', 'name[]': 'x' }, { courses: [], name: 'x' }], [{}, {}],
    [{ 'other[]': 'y', other: 'x' }, {}]]) {
    const req = { method: 'GET', query: sent };
    readRequest({ query }, req);
    assert.deepEqual({ ...req.query }, read, JSON.stringify(sent));
  }
  // In both ways, whichever comes first and whatever is in them: an empty one would hide what the other one asks for
  for (const sent of [{ courses: '', 'courses[]': '5' }, { 'courses[]': ['5'], courses: undefined }, { courses: '5', 'courses[]': '5' }]) {
    assert.throws(() => readRequest({ query }, { method: 'GET', query: sent }), { statusCode: 400, message: 'The courses is there twice' }, JSON.stringify(sent));
  }
  assert.throws(() => readRequest({ query }, { method: 'GET', query: { name: 'x', 'name[]': 'y' } }), { details: { fields: { name: 'The name is there twice' } } });
});

test('none of them, on purpose: null only', async () => {
  const kind = orNone(id('It'));
  assert.deepEqual([await read(kind, null), await read(kind, '3')], [{ is: null }, { is: 3 }]);
  for (const nothing of [undefined, '']) assert.deepEqual(await read(kind, nothing), { says: 'It is missing' });
});

test('the fields of one record, for a route that refuses each alone', () => {
  const fields = { id: id('The number'), name: text('The name'), note: optional(text('The note')) };
  assert.deepEqual({ ...readFields(fields, { id: '3', name: 'a', other: 1 }).values }, { id: 3, name: 'a' });
  assert.deepEqual(readFields(fields, { id: 'x' }), { says: 'The number isn\'t a number. The name is missing' });
});

test('what may be left out, but not emptied', async () => {
  const kind = orStays(trimmed(text('It')));
  assert.deepEqual([await read(kind, undefined), await read(kind, ' a ')], [{ is: undefined }, { is: 'a' }]);
  for (const nothing of [null, '', ' ']) assert.deepEqual(await read(kind, nothing), { says: 'It is missing' }, JSON.stringify(nothing));
});

test('not sent, sent empty, and sent are three things', async () => {
  const fields = { note: optional(text('The note')), on: optional(yesNo('On'), { empty: false }), tags: optional(listOf('The tags', text('a tag')), { empty: [] }), state: optional(text('The state'), { empty: STAYS }), places: optional(number('The places')) };
  const { got: notSent } = await ask({ body: fields });
  assert.deepEqual(notSent.body, {}, 'the database leaves them');
  for (const empty of [null, '']) {
    const { got } = await ask({ body: fields }, { body: Object.fromEntries(Object.keys(fields).map((name) => [name, empty])) });
    assert.deepEqual(got.body, { note: null, on: false, tags: [], places: null }, 'and the state stays');
  }
  assert.deepEqual((await ask({ body: fields }, { body: { on: false, places: 0, tags: [] } })).got.body, { on: false, places: 0, tags: [] }, 'a no, a zero and an empty list are values');
});

test('a wrong request: one 400 with every field that is wrong, and never what was sent', async () => {
  const accepts = { query: { roomId: id('The room\'s number') }, body: { name: text('The name'), until: day('The last day'), places: number('The places') } };
  let ran = false;
  const { status, answer } = await ask(accepts, { query: { roomId: 'secret-1' }, body: { until: 'secret-2', places: 4 }, handler: () => { ran = true; } });
  const fields = { roomId: 'The room\'s number isn\'t a number', name: 'The name is missing', until: 'The last day can\'t be read' };
  const says = Object.values(fields).join('. ');
  assert.deepEqual([status, ran, answer], [400, false, { error: says, message: says, code: 'VALIDATION_ERROR', statusCode: 400, details: { fields } }]);
  assert.doesNotMatch(JSON.stringify([answer, logged]), /secret/);
});

test('whatever comes in place of a record is one without fields', async () => {
  for (const body of [undefined, null, '', 'text', 7, [{ name: 'x' }], true]) {
    assert.equal((await ask({ body: { name: text('The name') } }, { body })).answer.error, 'The name is missing', JSON.stringify(body));
    assert.deepEqual((await ask({ body: { name: optional(text('The name')) } }, { body })).got.body, {});
  }
  // What every object has is no field that was sent
  assert.equal((await ask({ body: { constructor: text('It') } }, { body: {} })).answer.error, 'It is missing');
  assert.equal((await ask({ query: { limit: number('The limit') } }, { query: { limit: ['1', '2'] } })).answer.error, 'The limit isn\'t a number', 'asked twice');
});

test('what isn\'t declared doesn\'t reach the route: said in development, by name and once, never with a value', async () => {
  const accepts = { query: { id: id('It') }, body: { rows: listOf('The rows', recordOf('a row', { id: id('its number') })) } };
  const sent = { query: { id: '7', extra: 'secret' }, body: { rows: [{ id: 1, title: 'secret' }, { id: 2, title: 'secret', more: 1 }], name: 'secret' } };
  for (const turn of [1, 2]) {
    const { status, got } = await ask(accepts, sent);
    assert.deepEqual([status, got.query, JSON.parse(JSON.stringify(got.body))], [200, { id: 7 }, { rows: [{ id: 1 }, { id: 2 }] }], `a screen may send more, turn ${turn}`);
  }
  assert.deepEqual(warned(), [['PUT /api/rooms/[id] doesn\'t accept, and didn\'t get: extra, rows.title, rows.more, name']]);
});

const inProduction = async (t, act) => {
  const was = process.env.NODE_ENV;
  t.after(() => { if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was; });
  process.env.NODE_ENV = 'production';
  return act();
};

test('a route that reads a field it didn\'t declare fails in development, and nobody notices in production', async (t) => {
  const accepts = { query: { id: id('It') }, body: { name: optional(text('The name')), rows: optional(listOf('The rows', recordOf('a row', { id: id('its number') }))) } };
  const request = { query: { id: '7' }, body: { other: 'x', rows: [{ id: 1 }] } };
  const reads = { 'the body': (req) => req.body.other, 'taken apart': ({ body: { name, other } }) => [name, other], 'the query': (req) => req.query.page, 'a row': (req) => req.body.rows[0].title };
  for (const [what, handler] of Object.entries(reads)) {
    const { status, answer } = await ask(accepts, { ...request, handler });
    assert.deepEqual([status, answer.code], [500, 'INTERNAL_ERROR'], what);
  }
  const req = { method: 'PUT', url: '/', ...request };
  readRequest(accepts, req);
  assert.throws(() => req.body.other, /reads "other", which it doesn't declare/);
  assert.throws(() => req.body.rows[0].title, /reads "rows\.title"/);
  // What is asked of every object is no field
  assert.equal(req.body.name, undefined);
  assert.deepEqual([JSON.stringify(req.body), { ...req.body }.rows.length, String(req.query), await req.query === req.query], ['{"rows":[{"id":1}]}', 1, '[object Object]', true]);
  // Prisma asks these of a record that goes into a JSON column
  for (const name of ['toJSON', '$type', '__prismaRawParameters__', 'toStringTag', 's']) assert.equal(req.body.rows[0][name], undefined, name);

  logged.length = 0;
  await inProduction(t, async () => {
    await ask(accepts, { ...request, body: { neverSaidBefore: 'x' } });
    for (const [what, handler] of Object.entries(reads)) {
      let got;
      const { status } = await ask(accepts, { ...request, handler: (one, res) => { got = handler(one); res.status(200).json({}); } });
      assert.deepEqual([status, [got].flat().every((one) => one === undefined)], [200, true], what);
    }
  });
  assert.deepEqual(warned(), [], 'and it says nothing there');
});

test('only logs: nothing is refused or changed, and the log has names of declared fields and reasons', async (t) => {
  const sent = { query: { id: '7' }, body: { name: 'x'.repeat(10001), places: 'secret', until: '2027-02-30', other: 'secret', rows: 'x' } };
  const accepts = { onlyLogs: true, query: { id: id('It') }, body: { name: text('The name'), places: number('The places'), until: day('The day'), needed: text('It'), rows: listOf('The rows', id('a row')) } };
  for (const act of [(one) => one(), (one) => inProduction(t, one)]) {
    logged.length = 0;
    const { status, got } = await act(() => ask(accepts, structuredClone(sent)));
    assert.deepEqual([status, got], [200, sent]);
    assert.deepEqual(warned(), [['A request differs from what the route accepts', { route: 'PUT /api/rooms/[id]', fields: ['name: too long', 'places: not a number', 'until: not a day', 'needed: missing', 'rows: not a list'], others: 1 }]]);
  }
  logged.length = 0;
  await ask({ onlyLogs: true, body: { name: text('The name') } }, { body: { name: 'x', other: 'y' } });
  assert.deepEqual(warned(), [], 'a request that fits is no line');
});

test('a fault in a kind itself is a failure, not a wrong request', async () => {
  const broken = { what: 'It', read: () => { throw new TypeError('x'); } };
  const { status, answer } = await ask({ body: { field: broken } }, { body: { field: 1 } });
  assert.deepEqual([status, answer.code], [500, 'INTERNAL_ERROR']);
});

test('the check comes after the scope, and before the route', async () => {
  let ran = false;
  for (const scope of ['org', 'admin', 'auth', 'platform']) {
    const { status, answer } = await ask({ body: { name: text('The name') } }, { scope, handler: () => { ran = true; } });
    assert.ok([401, 403, 404].includes(status), `${scope}: ${status}`);
    assert.doesNotMatch(JSON.stringify(answer), /The name/, `${scope}: nobody learns the fields of a route they may not use`);
  }
  assert.equal(ran, false);
});

test('a method without accepts gets the request as it was sent', async () => {
  const query = { a: '1' };
  const body = { b: '2' };
  const res = makeRes();
  let got;
  await createHandler({ scope: 'public', accepts: { PUT: { body: {} } }, PUT: () => {}, POST: (req, answer) => { got = req; answer.status(200).json({}); } })({ method: 'POST', url: '/', query, body, headers: {}, cookies: {} }, res);
  assert.ok(got.query === query && got.body === body);
  assert.throws(() => createHandler({ scope: 'public', accepts: { PUT: {}, POST: {} }, PUT: () => {} }), /accepts names POST/);
});

test('a failure after the check is logged with the route\'s own parts, as before', async () => {
  const { status } = await ask({ query: { roomId: id('It') } }, { url: '/api/rooms/7/notes?page=3', query: { roomId: '7', page: '3' }, handler: () => { throw new TypeError('x'); } });
  assert.equal(status, 500);
  assert.match(JSON.stringify(logged.filter(([name]) => name === 'error')), /\/api\/rooms\/\[roomId\]\/notes/);
});

test('the screens show the sentence, in both places where they read a refusal', async () => {
  const { refusalText } = await import('../../src/utils/refusalText.js');
  const { readFileSync } = await import('node:fs');
  // organizationApi.js takes the whole store with it: only this function of it
  const source = readFileSync(new URL('../../src/store/api/organizationApi.js', import.meta.url), 'utf8');
  const refusalOf = new Function(`return ${/export const refusalOf = (\([\s\S]*?\n\});/.exec(source)[1]}`)();
  const { status, answer } = await ask({ body: { until: day('The deadline') } }, { body: { until: 'soon' } });
  for (const show of [refusalText, refusalOf]) assert.equal(show({ status, data: answer }, 'Failed'), 'The deadline can\'t be read');
});
