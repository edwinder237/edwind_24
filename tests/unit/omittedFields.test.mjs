// Run with: node --test tests/unit/omittedFields.test.mjs
// Fields the shared database client leaves out of every result. Nothing here connects to a database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { OMITTED_FIELDS } from '../../src/lib/prisma/omittedFields.js';

const { Prisma } = createRequire(import.meta.url)('@prisma/client');
const root = fileURLToPath(new URL('../..', import.meta.url));

test('the shared client is made with the list, and every field on it exists', async () => {
  process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none'; // read when the client is made; never connected to
  const { default: client } = await import('../../src/lib/prisma.js');
  assert.deepEqual(client._globalOmit, OMITTED_FIELDS);
  for (const [name, fields] of Object.entries(OMITTED_FIELDS)) {
    const model = Prisma.dmmf.datamodel.models.find((candidate) => candidate.name === name);
    const known = model.fields.map((field) => field.name);
    assert.deepEqual(Object.keys(fields).filter((field) => !known.includes(field)), []);
  }
});

// A stand-in for the engine keeps the exact question the client asks the database
async function questions(run) {
  process.env.DATABASE_URL ||= 'postgresql://nobody@127.0.0.1:1/none';
  const { default: client } = await import('../../src/lib/prisma.js');
  const asked = [];
  client._engine.start = async () => {};
  client._engine.transaction = async () => ({ id: 'made-up', payload: {} });
  client._engine.request = async (question, { interactiveTransaction }) => {
    asked.push({ ...question, inTransaction: Boolean(interactiveTransaction) });
    return { data: { [question.action]: null } };
  };
  await run(client);
  return asked;
}

/** What is asked of a participant, wherever one is found in the question */
function askedOfAPerson({ modelName, query }) {
  const models = new Map(Prisma.dmmf.datamodel.models.map((model) => [model.name, model.fields]));
  const found = [];
  const walk = (name, { selection }) => {
    if (name === 'participants') found.push(selection);
    for (const [field, inner] of Object.entries(selection)) {
      if (typeof inner === 'object') walk(models.get(name).find((candidate) => candidate.name === field).type, inner);
    }
  };
  walk(modelName, query);
  return found;
}

const person = { firstName: 'Made', lastName: 'Up', email: 'made-up@example.test', sub_organization: 1, credentials: { a: 1 }, profilePrefs: { b: 2 } };
const EVERYWHERE = {
  read: (db) => db.participants.findFirst({ where: { id: 'x' } }),
  'read of many': (db) => db.participants.findMany({ include: { role: true } }),
  create: (db) => db.participants.create({ data: person }),
  update: (db) => db.participants.update({ where: { id: 'x' }, data: { credentials: { a: 2 } }, include: { role: true } }),
  'one level down': (db) => db.project_participants.findFirst({ include: { participant: true } }),
  'three levels down': (db) => db.events.findMany({ include: { event_attendees: { include: { enrollee: { include: { participant: { include: { training_recipient: true } } } } } } } })
};

test('the fields are left out of a read, a create and an update, at any depth, also in a transaction', async () => {
  for (const [name, run] of Object.entries(EVERYWHERE)) {
    for (const inTransaction of [false, true]) {
      const asked = await questions((client) => (inTransaction ? client.$transaction(run) : run(client)));
      assert.equal(asked.length, 1, name);
      assert.equal(asked[0].inTransaction, inTransaction, name);
      const people = askedOfAPerson(asked[0]);
      assert.equal(people.length, 1, name);
      assert.equal(people[0].$scalars, true, `${name}: the other fields are still asked for`);
      assert.deepEqual([people[0].credentials, people[0].profilePrefs], [false, false], name);
    }
  }
});

test('they are written as before, and read when asked for by name', async () => {
  const [created] = await questions((client) => client.participants.create({ data: person }));
  assert.deepEqual(Object.keys(created.query.arguments.data).sort(), Object.keys(person).sort());
  const select = { credentials: true, profilePrefs: true };
  const [direct, nested] = await questions(async (client) => {
    await client.participants.findFirst({ select });
    await client.project_participants.findFirst({ select: { participant: { select } } });
  });
  for (const question of [direct, nested]) assert.deepEqual(askedOfAPerson(question), [select]);
});

test('nothing in the app asks for one of them, or makes a client without the list', () => {
  const found = (pattern) => {
    try {
      return execFileSync('grep', ['-rnE', '--include=*.js', '--include=*.mjs', pattern, 'src'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
    } catch (error) {
      if (error.status === 1) return []; // grep found nothing
      throw error;
    }
  };
  const names = Object.values(OMITTED_FIELDS).flatMap((fields) => Object.keys(fields)).join('|');
  const asked = found(`\\b(${names}): *true`).filter((line) => !line.startsWith('src/lib/prisma/omittedFields.js:'));
  assert.deepEqual(asked, []);
  assert.deepEqual(found('new PrismaClient\\(').map((line) => line.split(':')[0]), ['src/lib/prisma.js']);
});
