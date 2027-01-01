// Run with: node --test tests/unit/closedConnections.test.mjs
// Connections that the database has closed (src/lib/prisma/closedConnections.js). Through the app's own client, with a
// stand-in for its engine: it notes each step, and fails as the real one does.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none'; // read when the client is made; never connected to
const { default: db } = await import('../../src/lib/prisma.js');
const { outliveClosedConnections } = await import('../../src/lib/prisma/closedConnections.js');

// As the client gave it when a real database was restarted under a question (PrismaClientUnknownRequestError, no code)
const ENDED = 'Error occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "57P01", message: "terminating connection due to administrator command", severity: "FATAL", detail: None, column: None, hint: None }), transient: false })';
const failure = (code) => (code === ENDED ? new Error(ENDED) : Object.assign(new Error('Words of the database'), { code }));
/** What happened, in order, and what fails: for 'ask' and for 'begin' a list of codes, one for each time */
let steps; let fails;
beforeEach(() => { steps = []; fails = { ask: [], begin: [] }; });
const step = (kind, name) => { steps.push(name); const code = fails[kind]?.shift(); if (code) throw failure(code); };
db._engine.start = async () => {};
db._engine.transaction = async (what) => { if (what === 'start') step('begin', 'begin'); else steps.push(what); return { id: 'made-up', payload: {} }; };
db._engine.request = async ({ modelName, action }, { interactiveTransaction }) => {
  step('ask', `${action} ${modelName}${interactiveTransaction ? ' in it' : ''}`);
  return { data: { [action]: action === 'findMany' ? [] : null } };
};
db._engine.requestBatch = async (questions, { transaction }) => {
  step('ask', `${questions.length} together${transaction ? ' in a transaction' : ''}`);
  return questions.map(({ action }) => ({ data: { [action]: null } }));
};
const person = () => db.user.findUnique({ where: { workos_user_id: 'x' }, select: { id: true } });

test('reading: the closed connections are thrown out, all of them, and it is asked again', async () => {
  fails = { ask: ['P1017'], begin: ['P1017', 'P1017'] };
  assert.equal(await person(), null);
  assert.deepEqual(steps, ['findUnique User', 'begin', 'begin', 'begin', 'commit', 'findUnique User']);
});

test('every way to read is asked again, also several questions that the client puts together', async () => {
  for (const ask of [() => db.projects.findMany(), () => db.projects.findFirst(), () => db.groups.findUnique({ where: { id: 1 } })]) {
    fails.ask = ['P1017'];
    await ask();
  }
  steps = []; fails.ask = ['P1017'];
  const where = (id) => ({ where: { id }, select: { id: true } });
  assert.deepEqual(await Promise.all([db.groups.findUnique(where(1)), db.groups.findUnique(where(2))]), [null, null]);
  assert.deepEqual([steps[0], steps.at(-1)], ['2 together', '2 together']);
});

test('a change isn\'t sent again, because it may have arrived, and neither is a raw question, whatever it says. The next question finds no closed connection', async () => {
  for (const change of [() => db.topics.create({ data: { title: 'x', createdBy: 'x', sub_organizationId: 1 } }), () => db.topics.updateMany({ data: { title: 'x' } }), () => db.topics.deleteMany({}), () => db.projects.delete({ where: { id: 1 } }), () => db.$executeRaw`UPDATE "topics" SET "title" = 'x'`,
    () => db.$queryRaw`SELECT 1`, () => db.$queryRaw`SELECT "id" FROM "users" FOR UPDATE`, () => db.$queryRawUnsafe('SELECT pg_advisory_lock(1)')]) {
    steps = []; fails = { ask: ['P1017'], begin: ['P1017'] };
    await assert.rejects(async () => change(), { code: 'P1017' });
    assert.deepEqual(steps.slice(1), ['begin', 'begin', 'commit'], steps[0]);
  }
});

test('a question that was running when the database ended its connection: the same, a reading one is asked again and a change isn\'t', async () => {
  fails = { ask: [ENDED], begin: [ENDED, 'P1017'] };
  assert.equal(await person(), null);
  assert.deepEqual(steps, ['findUnique User', 'begin', 'begin', 'begin', 'commit', 'findUnique User']);
  steps = []; fails.ask = [ENDED];
  await assert.rejects(async () => db.topics.updateMany({ data: { title: 'x' } }), /57P01/);
  assert.deepEqual(steps, ['updateMany topics', 'begin', 'commit']);
  steps = []; fails.ask = [ENDED];
  await assert.rejects(db.$transaction(async (tx) => { await tx.user.findFirst(); }), /57P01/);
  assert.deepEqual(steps, ['begin', 'findFirst User in it', 'rollback']);
});

test('a client that doesn\'t say whether a question is in a transaction: it counts as being in one', async () => {
  const begun = [];
  const plain = { $extends: ({ query }) => query, $transaction: async () => { begun.push('begin'); } };
  const { $allOperations } = outliveClosedConnections(plain);
  const ask = (more) => { let times = 0; return $allOperations({ operation: 'findMany', args: {}, query: async () => { times += 1; if (times === 1) throw failure('P1017'); return times; }, ...more }); };
  await assert.rejects(ask({}), { code: 'P1017' });
  assert.deepEqual(begun, []);
  assert.equal(await ask({ __internalParams: {} }), 2, 'and with it, asked again');
});

test('in a transaction nothing is asked again: it is over', async () => {
  fails.ask = ['P1017'];
  await assert.rejects(db.$transaction(async (tx) => { await tx.user.findFirst(); }), { code: 'P1017' });
  assert.deepEqual(steps, ['begin', 'findFirst User in it', 'rollback']);
  for (const ask of [(tx) => tx.user.updateMany({ data: { isActive: true } }), (tx) => tx.$queryRaw`SELECT "id" FROM "users" FOR UPDATE`]) {
    steps = []; fails.ask = ['P1017'];
    await assert.rejects(db.$transaction(async (tx) => { await ask(tx); }), { code: 'P1017' });
    assert.deepEqual([steps.length, steps.at(0), steps.at(-1)], [3, 'begin', 'rollback']);
  }
  // Also when the work goes on after its error
  steps = []; fails.ask = [undefined, 'P1017'];
  await db.$transaction(async (tx) => { await tx.topics.updateMany({ data: { title: 'x' } }); await tx.user.findFirst().catch(() => {}); });
  assert.deepEqual(steps, ['begin', 'updateMany topics in it', 'findFirst User in it', 'commit']);
  steps = []; fails.ask = ['P1017'];
  await assert.rejects(db.$transaction([db.user.findFirst(), db.projects.findFirst()]), { code: 'P1017' });
  assert.deepEqual(steps, ['2 together in a transaction']);
});

test('not for ever: three times, then the error', async () => {
  fails.ask = ['P1017', 'P1017', 'P1017', 'P1017'];
  await assert.rejects(async () => person(), { code: 'P1017' });
  assert.equal(steps.filter((one) => one.startsWith('find')).length, 3);
  steps = []; fails = { ask: ['P1017'], begin: Array(1000).fill('P1017') };
  await assert.rejects(async () => person(), { code: 'P1017' });
  assert.equal(steps.filter((one) => one === 'begin').length, 100);
});

test('no connection to be had: not asked again, so that nobody waits for one twice', async () => {
  fails = { ask: ['P1017'], begin: ['P1001'] };
  await assert.rejects(async () => person(), { code: 'P1017' });
  assert.deepEqual(steps, ['findUnique User', 'begin']);
});

test('any other error is the caller\'s, at once', async () => {
  for (const code of ['P2025', 'P2002', 'P2024', 'P1001']) {
    steps = []; fails.ask = [code];
    await assert.rejects(async () => person(), { code });
    assert.deepEqual(steps, ['findUnique User']);
  }
});
