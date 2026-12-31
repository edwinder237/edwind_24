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
const { errorFacts, logFailure, routePatternOf } = await import('../../src/lib/errors/errorLog.js');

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
  assert.match(log, /FakeDatabaseError/);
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
