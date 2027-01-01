// Run with: node --test tests/unit/errorShape.test.mjs
// Every answer that says no has one shape, whatever the route wrote: `error` with why not and `code`
// with the kind of refusal, next to everything the route gave (src/lib/api/errorShape.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
test.beforeEach((t) => { for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, () => {}); });

useAsSharedClient(() => createSchemaDb({ user: [] }));
const { inOneShape } = await import('../../src/lib/api/errorShape.js');
const { createHandler } = await import('../../src/lib/api/createHandler.js');
const { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError, AppError } = await import('../../src/lib/errors/index.js');

async function answer(GET, { scope = 'public', method = 'GET' } = {}) {
  const res = makeRes();
  await createHandler({ scope, GET })({ method, url: '/', query: {}, body: {}, headers: {} }, res);
  return { status: res.statusCode, body: res.body };
}
const says = (status, body) => answer((req, res) => res.status(status).json(body));

test('what a route wrote stays as it is, and what is missing is filled in', async () => {
  assert.deepEqual(await says(404, { error: 'Course not found' }), { status: 404, body: { error: 'Course not found', message: 'Course not found', code: 'NOT_FOUND' } });
  assert.deepEqual(await says(400, { success: false, message: 'Course ID is required' }),
    { status: 400, body: { success: false, message: 'Course ID is required', error: 'Course ID is required', code: 'VALIDATION_ERROR' } });
  const limit = { error: 'Resource limit exceeded', message: 'You have reached your limit', reason: 'plan_upgrade_required', limit: 3, details: [{ row: 1 }], code: 'OWN_CODE' };
  assert.deepEqual(await says(403, limit), { status: 403, body: limit });
  assert.deepEqual((await says(400, { error: { name: 'Required' }, message: 'Not saved' })).body.error, { name: 'Required' }, 'also something that is not a text');
  assert.equal((await says(400, { error: '', message: 'Not saved' })).body.error, '');
  assert.deepEqual((await says(409, { success: false })).body, { success: false, code: 'CONFLICT' }, 'no words are made up');
  assert.equal((await says(409, { message: ['one', 'two'] })).body.error, undefined, 'a list is no text');
});

const withMessage = async (status, error, rest) => (await says(status, { error, ...rest })).body.message;

test('a refusal says why in `message` too, for the screens that read only that', async () => {
  for (const error of ['Course not found', "The deadline can't be read. The title is missing", 'At most 50 participants at a time', '3 of them are not in this project', '"Plan" is taken', 'Éléments introuvables ici']) {
    for (const status of [400, 403, 404, 409, 499]) assert.equal(await withMessage(status, error), error, error);
    for (const status of [500, 502, 503]) assert.equal(await withMessage(status, error), undefined, `${status}: the screen's general text`);
  }
  assert.equal(await withMessage(400, 'Limit reached', { message: 'You have 3 of 3 projects' }), 'You have 3 of 3 projects', "the route's own stays");
  assert.equal(await withMessage(400, 'Limit reached here', { message: '' }), '');
  const thrown = await answer(() => { throw new NotFoundError('Course not found'); });
  assert.deepEqual([thrown.body.error, thrown.body.message], ['Course not found', 'Course not found']);
});

test('what only the code knows is not shown to a person', async () => {
  for (const error of ['Unauthorized', 'NO_ORGANIZATION', 'id is required', 'courseId is required', 'Invalid subOrganizationId', 'Missing required fields: moduleId and objective', 'sub_organizationId is required',
    'Groups must be an array', 'Input parameter is required', 'Invalid JSONContent', 'Organization context required', 'Resource not found', 'Validation failed', 'Method not allowed', '', ' ', { name: 'Required' }, ['One', 'two']]) {
    assert.equal(await withMessage(400, error), undefined, JSON.stringify(error));
  }
  for (const Kind of [UnauthorizedError, ForbiddenError, NotFoundError, ValidationError, ConflictError]) {
    assert.equal((await answer(() => { throw new Kind(); })).body.message, undefined, `${Kind.name} without words of its own`);
  }
});

test('the two places where the screens read a refusal show the same sentence as before', async () => {
  const { refusalText } = await import('../../src/utils/refusalText.js');
  for (const error of ['Course not found', 'courseId is required']) {
    const { status, body } = await says(404, { error });
    assert.equal(refusalText({ status, data: body }, 'Failed'), error);
  }
  const failed = await says(500, { error: 'Something broke here' });
  assert.equal(refusalText({ status: 500, data: failed.body }, 'Failed'), 'Failed');
});

test('a yes is never touched, whatever it holds', async () => {
  for (const status of [200, 201, 207, 302]) {
    const body = { success: false, message: 'Nothing to sync' };
    assert.deepEqual(await says(status, body), { status, body: { success: false, message: 'Nothing to sync' } }, String(status));
    assert.equal(inOneShape(status, body), body, 'not even a copy');
  }
  assert.deepEqual((await answer((req, res) => res.json({ message: 'Saved' }))).body, { message: 'Saved' }, 'without a status');
});

test('something that is not an object goes out as it is, and a body a route shares is not changed', async () => {
  for (const body of [undefined, null, 'No', 7, ['No']]) assert.deepEqual((await says(400, body)).body, body, JSON.stringify(body));
  const own = new (class { toJSON() { return { error: 'Own' }; } })();
  assert.equal((await says(400, own)).body, own);
  const shared = Object.freeze({ message: 'Not possible' });
  assert.deepEqual((await says(400, shared)).body, { message: 'Not possible', error: 'Not possible', code: 'VALIDATION_ERROR' });
  assert.deepEqual(shared, { message: 'Not possible' });
});

test('the code of a status is the one its error class has', async () => {
  for (const [Kind, status] of [[ValidationError, 400], [UnauthorizedError, 401], [ForbiddenError, 403], [NotFoundError, 404], [ConflictError, 409], [AppError, 500]]) {
    const thrown = await answer(() => { throw new Kind('Not possible'); });
    assert.deepEqual([thrown.status, thrown.body.error, thrown.body.code], [status, 'Not possible', (await says(status, { error: 'x' })).body.code]);
  }
  const wrongMethod = await answer(() => {}, { method: 'PUT' });
  assert.deepEqual([wrongMethod.status, wrongMethod.body.code], [405, (await says(405, { error: 'x' })).body.code]);
  const codes = {};
  for (const status of [402, 418, 422, 429, 502, 503, 504, 599]) codes[status] = (await says(status, { error: 'x' })).body.code;
  assert.deepEqual(codes, { 402: 'REQUEST_REFUSED', 418: 'REQUEST_REFUSED', 422: 'REQUEST_REFUSED', 429: 'RATE_LIMIT_EXCEEDED', 502: 'BAD_GATEWAY', 503: 'SERVICE_UNAVAILABLE', 504: 'INTERNAL_ERROR', 599: 'INTERNAL_ERROR' });
});

// What screens decide by. A code that only says what the status says must never look like one of these
test('a filled-in code is never one that a screen gives a meaning of its own', async () => {
  const OWN = ['EMAIL_NOT_CONFIRMED', 'SUBSCRIPTION_LIVE', 'RESOURCE_NOT_IN_ORGANIZATION', 'ACCOUNT_INACTIVE', 'ORGANIZATION_INACTIVE', 'SUBSCRIPTION_INACTIVE', 'NO_ORGANIZATION_SELECTED'];
  for (let status = 400; status < 600; status += 1) {
    const { code } = inOneShape(status, { error: 'x' });
    assert.ok(typeof code === 'string' && !OWN.includes(code), `${status}: ${code}`);
    assert.equal(code === 'NOT_FOUND', status === 404, `${status}: ${code}`);
  }
});

test('the no of the checks before a route has the shape too, in every scope', async () => {
  for (const scope of ['org', 'admin', 'auth', 'platform']) {
    const { status, body } = await answer(() => assert.fail('the route ran'), { scope });
    assert.equal(status, 401, scope);
    assert.ok(typeof body.error === 'string' && typeof body.code === 'string', scope);
  }
  // The checks give all of it themselves today, so this looks at where the shape is put on: around them
  const source = readFileSync(new URL('../../src/lib/api/createHandler.js', import.meta.url), 'utf8');
  assert.match(source, /unknown scope[\s\S]*\n {2}wrapped = withOneErrorShape\(wrapped\);[\s\S]*\n {2}return withVerifiedIdentity\(wrapped\);\n\}\s*$/);
});

test('something unexpected says nothing about itself', async () => {
  const { status, body } = await answer(() => { throw new TypeError('secret detail'); });
  assert.deepEqual([status, body], [500, { error: 'Internal server error', code: 'INTERNAL_ERROR' }]);
});
