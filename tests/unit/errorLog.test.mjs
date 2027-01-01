// Run with: node --test tests/unit/errorLog.test.mjs
// The shared error handler logs what helps to find a fault and nothing a
// person typed or is: a database error with a name and an address in its
// message goes through the handler, and neither reaches the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFile } from 'node:fs/promises';

register('../helpers/routeLoader.mjs', import.meta.url);

// The handler as the browser would load it: before any logger is registered
const fresh = await import('../../src/lib/errors/index.js?before-registration');
const errors = await import('../../src/lib/errors/index.js');
const { errorFacts, logFailure, routePatternOf, OWN_REASONS } = await import('../../src/lib/errors/errorLog.js');
const { reasonOf } = await import('../../src/lib/errors/reasonOf.js');

const NAME = 'Jane Example-Person';
const ADDRESS = '12 Sample Street, Testville';
const EMAIL = 'jane.example@example.test';
const PERSON_ID = 'clperson0000000000000000x';

/** Shaped like the database client's known-request error, values in its message. */
class FakeDatabaseError extends Error {
  constructor() {
    super(`\nInvalid \`prisma.user.create()\` invocation:\n\nUnique constraint failed on the fields: (\`email\`)\nname: "${NAME}", address: "${ADDRESS}", email: "${EMAIL}"`);
    this.name = 'PrismaClientKnownRequestError';
    this.code = 'P2002';
    this.meta = { modelName: 'User', target: ['email'], cause: `Record for ${NAME}` };
  }
}

const request = () => ({
  method: 'POST',
  url: `/api/participants/${PERSON_ID}/tool-access?email=${encodeURIComponent(EMAIL)}`,
  query: { participantId: PERSON_ID, email: EMAIL },
  body: { name: NAME, address: ADDRESS },
  cookies: { workos_user_id: 'user_secret_cookie' },
  headers: { cookie: 'workos_user_id=user_secret_cookie' },
});

function capture(run) {
  const lines = [];
  const before = console.error;
  console.error = (...args) => lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  try { run(); } finally { console.error = before; }
  return lines.join('\n');
}

const answer = () => ({
  statusCode: 200, body: undefined,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

const PERSONAL = [NAME, ADDRESS, EMAIL, PERSON_ID, 'user_secret_cookie', 'Unique constraint failed', 'Testville'];

test('a database error through the handler: the log has the facts, none of the values', () => {
  errors.setFailureLogger(logFailure);
  const res = answer();
  const log = capture(() => errors.errorHandler(new FakeDatabaseError(), request(), res));

  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /Database error/);
  assert.match(log, /\/api\/participants\/\[participantId\]\/tool-access/, 'the route pattern');
  assert.match(log, /"method":"POST"/);
  assert.match(log, /P2002/);
  assert.match(log, /"model":"User"/);
  assert.match(log, /"fields":\["email"\]/);
  assert.match(log, /"stack":\["at /, 'stack frames, without the message');

  // The answer does not change
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Database error', code: 'DATABASE_ERROR' });
});

test('an unexpected error and a provider error: kind and code only', () => {
  errors.setFailureLogger(logFailure);
  const plain = new Error(`Could not save ${NAME} at ${ADDRESS}`);
  let log = capture(() => errors.errorHandler(plain, request(), answer()));
  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /Unexpected error/);
  assert.match(log, /"kind":"Error"/);

  const provider = Object.assign(new Error(`User ${EMAIL} not found`), { status: 404, rawData: { code: 'entity_not_found', message: EMAIL } });
  log = capture(() => errors.errorHandler(provider, request(), answer()));
  assert.ok(!log.includes(EMAIL));
  assert.match(log, /404 entity_not_found/);

  // A thrown value that is not an error, and a numeric code, do not break the handler
  const res = answer();
  log = capture(() => errors.errorHandler({ code: 42 }, request(), res));
  assert.equal(res.statusCode, 500);
  log = capture(() => errors.errorHandler(undefined, request(), answer()));
  assert.match(log, /Unexpected error/);
});

test('errors the app raised on purpose answer as before and are not logged', () => {
  const res = answer();
  const log = capture(() => errors.errorHandler(new errors.NotFoundError('Participant not found'), request(), res));
  assert.equal(log, '');
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error, 'Participant not found');
});

test('before the server registers its logger, only the kind of error is logged', () => {
  const log = capture(() => fresh.errorHandler(new FakeDatabaseError(), request(), answer()));
  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /PrismaClientKnownRequestError/, 'the error\'s own name, which a build keeps');
});

test('the route wrapper registers the safe logger', async () => {
  const source = await readFile(new URL('../../src/lib/api/createHandler.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ logFailure \} from '\.\.\/errors\/errorLog\.js';/);
  assert.match(source, /^setFailureLogger\(logFailure\);$/m);
});

test('route patterns: parts by name, ids hidden, no query string', () => {
  assert.equal(routePatternOf({ url: '/api/courses/12/modules?x=1', query: { courseId: '12', x: '1' } }), '/api/courses/[courseId]/modules');
  assert.equal(routePatternOf({ url: '/api/people/550e8400-e29b-41d4-a716-446655440000', query: {} }), '/api/people/:id');
  assert.equal(routePatternOf({ url: `/api/lookup/${encodeURIComponent(EMAIL)}`, query: {} }), '/api/lookup/:id');
  assert.equal(routePatternOf({ url: '/api/projects/fetchProjects', query: {} }), '/api/projects/fetchProjects');
  assert.equal(routePatternOf(undefined), 'unknown');
  assert.equal(errorFacts(new FakeDatabaseError(), undefined).route, 'unknown');
});

test('a message line written like a frame stays out: the header is cut off as a whole', () => {
  // A message over several lines, one of them in the engine's frame form
  const sneaky = new Error(`Lookup failed\n    at ${NAME} (${ADDRESS}:1:1)\n${EMAIL}`);
  const frames = errorFacts(sneaky, request()).stack;
  assert.ok(frames.length > 0, 'the real frames are kept');
  for (const frame of frames) {
    for (const value of PERSONAL) assert.ok(!frame.includes(value), `frame must not hold ${value}`);
    assert.match(frame, /^at /);
  }

  // A library's own stack: its header is not the error's own, so no frames
  const library = new Error('Request failed');
  library.stack = `LibraryError: ${NAME} at ${ADDRESS}\n    at ${EMAIL} (lib.js:1:1)\n    at handler (route.js:2:2)`;
  assert.deepEqual(errorFacts(library, request()).stack, []);

  // A message changed after the stack was written: no frames
  const changed = new Error('first');
  void changed.stack;
  changed.message = `about ${NAME}`;
  assert.deepEqual(errorFacts(changed, request()).stack, []);
});

test('a reason, kind, model or field made from input is left out', () => {
  const long = 'x'.repeat(81);
  const made = (fields) => Object.assign(new Error('failed'), fields);

  assert.equal(errorFacts(made({ code: `bad ${EMAIL}` }), request()).reason, 'unknown', 'a code with an address');
  assert.equal(errorFacts(made({ code: long }), request()).reason, 'unknown', 'a code too long');
  assert.equal(errorFacts(made({ status: 409, code: 'P2002' }), request()).reason, '409 P2002');
  assert.equal(errorFacts(made({ rawData: { code: `${NAME}\nnext line` } }), request()).reason, 'unknown');

  class Named extends Error {}
  Object.defineProperty(Named, 'name', { value: `${NAME}, ${ADDRESS}` });
  assert.equal(errorFacts(new Named('failed'), request()).kind, 'unknown');
  Object.defineProperty(Named, 'name', { value: long });
  assert.equal(errorFacts(new Named('failed'), request()).kind, 'unknown');

  const facts = errorFacts(made({ code: 'P2002', meta: { modelName: NAME, target: [`${EMAIL}`, 'email'], field_name: long.repeat(2) } }), request());
  assert.equal(facts.model, undefined, 'a model name that is not a name');
  assert.deepEqual(facts.fields, ['email'], 'only field names that fit');
  assert.equal(errorFacts(made({ meta: { modelName: long } }), request()).model, undefined, 'a model name too long');
  assert.equal(errorFacts(made({ meta: { modelName: 'organization_tools' } }), request()).model, 'organization_tools');
});

test('route patterns use only the route\'s own parts, never names the caller chose', () => {
  // The caller adds ?Jane=<the id>: the name is not logged, the id is hidden
  const req = { url: `/api/participants/${PERSON_ID}/tool-access?${encodeURIComponent(NAME)}=${PERSON_ID}`, query: { [NAME]: PERSON_ID } };
  const route = routePatternOf(req);
  assert.equal(route, '/api/participants/:id/tool-access');
  // A route part sent again in the query string is treated as the caller's
  assert.equal(routePatternOf({ url: '/api/courses/12?courseId=12', query: { courseId: '12' } }), '/api/courses/:id');
  // A route part whose name is not a name is not logged
  assert.equal(routePatternOf({ url: '/api/courses/abc', query: { 'bad name': 'abc' } }), '/api/courses/:id');
  assert.equal(routePatternOf({ url: '/api/courses/12/modules', query: { courseId: '12' } }), '/api/courses/[courseId]/modules');
});

test('logging never throws: a getter that throws, a Symbol as code', () => {
  const throwing = new Error('failed');
  Object.defineProperty(throwing, 'code', { get() { throw new Error(`getter for ${NAME}`); } });
  const symbol = Object.assign(new Error('failed'), { code: Symbol('code') });
  const brokenRequest = { get url() { throw new Error(`url of ${NAME}`); } };

  for (const [error, req] of [[throwing, request()], [symbol, request()], [new Error('failed'), brokenRequest]]) {
    let log;
    assert.doesNotThrow(() => { log = capture(() => logFailure('Failed', error, req)); });
    assert.equal(log, 'A failure was logged without its facts: they could not be read');
  }

  // Through the handler too, before and after the server's logger is registered
  const constructorGetter = Object.create(Error.prototype, { constructor: { get() { throw new Error('no'); } } });
  assert.doesNotThrow(() => capture(() => fresh.errorHandler(constructorGetter, request(), answer())));
  errors.setFailureLogger(logFailure);
  const res = answer();
  assert.doesNotThrow(() => capture(() => errors.errorHandler(symbol, request(), res)));
  assert.equal(res.statusCode, 500);
});

test('a reason of two words or more is left out: a status and one word only', () => {
  const made = (fields) => Object.assign(new Error('failed'), fields);
  assert.equal(errorFacts(made({ code: 'Jane Example' }), request()).reason, 'unknown', 'a name of two words as code');
  assert.equal(errorFacts(made({ status: 400, code: 'Jane Example' }), request()).reason, 'unknown');
  assert.equal(errorFacts(made({ name: 'Jane Example' }), request()).reason, 'unknown', 'a name of two words as name');
  // The same where only the reason is logged
  for (const [error, reason] of [
    [made({ code: 'Jane Example' }), 'unknown'], [made({ status: 422, code: `user_${EMAIL}` }), 'unknown'], [made({ code: `${'a'.repeat(61)}` }), 'unknown'], [made({ code: { of: 'values' } }), 'unknown'], [undefined, 'unknown'],
    [made({ status: 422, code: 'user_not_found' }), '422 user_not_found'], [made({ status: 500 }), '500'], [made({ code: 'P1017' }), 'P1017'], [new TypeError('Jane'), 'TypeError']
  ]) assert.equal(reasonOf(error), reason);
  assert.equal(errorFacts(made({ status: 404, rawData: { code: 'entity_not_found' } }), request()).reason, '404 entity_not_found');
  assert.equal(errorFacts(made({ code: 'ECONNREFUSED' }), request()).reason, 'ECONNREFUSED');
  assert.equal(errorFacts(made({ status: 500 }), request()).reason, '500');
});

test('the stack: only the error\'s own header is cut, then only lines in the exact frame form', () => {
  const FILE = '/app/src/lib/sample.js:10:5';
  const own = (stack) => Object.assign(new Error('failed'), { stack });

  // A first line as long as the header but not the header: no frames
  const sameLength = own(`${'#'.repeat('Error: failed'.length)}\n    at handler (${FILE})`);
  assert.deepEqual(errorFacts(sameLength, request()).stack, []);

  // Under the header, reading stops at the first line not in the frame form
  for (const notFrame of [EMAIL, `  at ${NAME} (${FILE})`, `\tat handler (${FILE})`, `at handler (${FILE})`, '    at ']) {
    const frames = errorFacts(own(`Error: failed\n${notFrame}\n    at later (${FILE})`), request()).stack;
    assert.deepEqual(frames, [], `stops at ${JSON.stringify(notFrame)}`);
  }
  assert.deepEqual(errorFacts(own(`Error: failed\n    at handler (${FILE})\n    at file:///app/x.mjs:1:2\n    at async node:internal/process/task_queues:95:5`), request()).stack,
    [`at handler (${FILE})`, 'at file:///app/x.mjs:1:2', 'at async node:internal/process/task_queues:95:5']);
});

test('a library\'s lines like frames, with values in them, are left out', () => {
  const FILE = '/app/src/lib/sample.js:10:5';
  const stack = [
    'Error: failed',
    `    at handler (${FILE})`,
    `    at ${EMAIL} (${FILE})`,
    `    at handler (${NAME}, ${ADDRESS})`,
    `    at lookup (${EMAIL}:1:1)`,
    `    at ${NAME}:1:1`,
    '    at Array.map (<anonymous>)',
    `    at async Promise.all (index 0)`,
    `    at next (node:internal/process/task_queues:95:5)`,
  ].join('\n');
  const frames = errorFacts(Object.assign(new Error('failed'), { stack }), request()).stack;
  assert.deepEqual(frames, [`at handler (${FILE})`, 'at next (node:internal/process/task_queues:95:5)']);
});

test('before registration, a kind made from input is not logged', () => {
  class Named extends Error {}
  Object.defineProperty(Named, 'name', { value: `${NAME}, ${ADDRESS}` });
  const log = capture(() => fresh.errorHandler(new Named('failed'), request(), answer()));
  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /"kind":"object"/);
});

test('a method made from input is left out', () => {
  assert.equal(errorFacts(new Error('failed'), { ...request(), method: `POST ${EMAIL}` }).method, undefined);
  assert.equal(errorFacts(new Error('failed'), { ...request(), method: 'post' }).method, undefined);
  assert.equal(errorFacts(new Error('failed'), request()).method, 'POST');
});

test('Stripe\'s request id and decline code are logged when they fit; nothing else of Stripe\'s', () => {
  // Shaped like Stripe's card error: its message and raw reply can name the customer
  const declined = Object.assign(new Error(`Your card was declined, ${NAME}`), {
    type: 'StripeCardError', code: 'card_declined', statusCode: 402,
    requestId: 'req_AbC123xyz', decline_code: 'insufficient_funds',
    raw: { message: `Card of ${NAME}`, billing_details: { address: ADDRESS } },
  });
  const facts = errorFacts(declined, request());
  assert.equal(facts.requestId, 'req_AbC123xyz');
  assert.equal(facts.declineCode, 'insufficient_funds');
  assert.equal(facts.reason, 'card_declined');
  assert.equal(facts.status, 402);
  for (const value of PERSONAL) assert.ok(!JSON.stringify(facts).includes(value), `facts must not hold ${value}`);

  for (const requestId of [`req_${NAME}`, `req_${'a'.repeat(41)}`, 'request_123', EMAIL, 42]) {
    assert.equal(errorFacts(Object.assign(new Error('x'), { requestId }), request()).requestId, undefined, String(requestId));
  }
  for (const declineCode of [NAME, 'Insufficient', 'a'.repeat(41), 'do-not-honor', 7]) {
    assert.equal(errorFacts(Object.assign(new Error('x'), { decline_code: declineCode }), request()).declineCode, undefined, String(declineCode));
  }
});

test('our own fixed reasons are logged; any other reason is not', () => {
  for (const reason of OWN_REASONS) {
    assert.equal(errorFacts(Object.assign(new Error(reason), { reason }), request()).detail, reason);
  }
  for (const reason of [NAME, 'row_changed', `row_changed_meanwhile ${EMAIL}`, { toString: () => 'row_changed_meanwhile' }]) {
    assert.equal(errorFacts(Object.assign(new Error('x'), { reason }), request()).detail, undefined, String(reason));
  }
});
