// Run with: node --test tests/unit/serverErrorLogs.test.mjs
// Routes and server helpers that catch a failure themselves log its facts
// only: a database or provider error with a name and an address in its
// message is caught, and neither reaches the log. The answers don't change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // read when the subscription service loads; nothing is sent
register('../helpers/routeLoader.mjs', import.meta.url);

const NAME = 'Jane Example-Person';
const ADDRESS = '12 Sample Street, Testville';
const EMAIL = 'jane.example@example.test';
const PERSONAL = [NAME, ADDRESS, EMAIL, 'Foreign key constraint', 'Testville'];

/** Shaped like the database client's known-request error, values in its message. */
class FakeDatabaseError extends Error {
  constructor() {
    super(`Foreign key constraint violated: name "${NAME}", address "${ADDRESS}", email "${EMAIL}"`);
    this.name = 'PrismaClientKnownRequestError';
    this.code = 'P2003';
    this.meta = { modelName: 'organization_tools', field_name: 'sub_organizationId', cause: `Record for ${NAME}` };
  }
}

let failWith = null;
const failing = () => async () => { throw failWith; };
globalThis.prisma = {
  organization_tools: { create: failing(), findFirst: failing(), update: failing() },
  organizations: { findUnique: failing() },
  projects: { findUnique: async () => ({ id: 31, sub_organizationId: 7, training_recipient: { id: 3 } }), count: async () => 0 },
  sub_organization_participant_role: { findMany: async () => [] },
  participants: { findMany: async () => [], count: async () => 1 }, // no new place in the plan
  $transaction: async (work) => work({ $queryRaw: async () => [{ free: true }], participants: { findMany: failing() } }),
};

const tools = (await import('../../src/pages/api/organization-tools/index.js')).default;
const { fetchOrganizationLogo, fetchOrganizationDetails } = await import('../../src/lib/email/helpers.js');
const importCsv = (await import('../../src/pages/api/participants/import-csv.js')).default;

async function capture(run) {
  const lines = [];
  const before = console.error;
  console.error = (...args) => lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  try { return { result: await run(), log: lines.join('\n') }; } finally { console.error = before; }
}

const answer = () => ({
  statusCode: 200, body: undefined,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

test('a route that catches a database error logs its facts, none of its values', async () => {
  failWith = new FakeDatabaseError();
  const res = answer();
  const req = {
    method: 'POST',
    url: '/api/organization-tools',
    query: {},
    body: { name: NAME, toolDescription: ADDRESS },
    orgContext: { userId: 'user_1', subOrganizationIds: [7] },
  };
  const { log } = await capture(() => tools.POST(req, res));

  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /Error creating organization tool/);
  assert.match(log, /"route":"\/api\/organization-tools"/);
  assert.match(log, /"method":"POST"/);
  assert.match(log, /P2003/);
  assert.match(log, /"model":"organization_tools"/);
  assert.match(log, /"fields":\["sub_organizationId"\]/);
  assert.match(log, /"stack":\["at /);

  // The answer does not change
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Failed to create organization tool' });
});

test('a server helper with no request logs the kind and reason only', async () => {
  failWith = new Error(`Could not read the organisation of ${NAME} at ${ADDRESS}`);
  for (const read of [fetchOrganizationLogo, fetchOrganizationDetails]) {
    const { result, log } = await capture(() => read('org_1'));
    assert.equal(result, null, 'the helper still answers nothing');
    for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
    assert.match(log, /"kind":"Error"/);
    assert.match(log, /"route":"unknown"/);
  }
});

test('importing people: a failed row logs no email and no values', async () => {
  failWith = new FakeDatabaseError();
  const res = answer();
  const req = {
    method: 'POST',
    url: '/api/participants/import-csv',
    query: {},
    body: { projectId: 31, participants: [{ email: EMAIL, firstName: NAME, lastName: 'Example' }] },
    orgContext: { userId: 'user_1', organizationId: 'org_1', subOrganizationIds: [7] },
  };
  const { log } = await capture(() => importCsv.POST(req, res));

  for (const value of PERSONAL) assert.ok(!log.includes(value), `log must not hold ${value}`);
  assert.match(log, /Error processing participant/);
  assert.match(log, /"route":"\/api\/participants\/import-csv"/);
  assert.match(log, /P2003/);

  // The answer does not change: the row is reported back to the person importing
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.errors, [{ email: EMAIL, error: 'This person could not be imported. Check the row and try again.' }]);
});
