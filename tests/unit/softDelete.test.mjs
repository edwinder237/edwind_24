// Run with: node --test tests/unit/softDelete.test.mjs
// Deleted records stay, marked, and aren't found (src/lib/prisma/softDelete.js). Through a real client whose last step,
// the database, is taken out: it notes what would have been asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma, PrismaClient } from '@prisma/client';
import { MARKED_MODELS, keepDeletedRecords } from '../../src/lib/prisma/softDelete.js';

const asked = [];
const db = new PrismaClient({ datasources: { db: { url: 'postgresql://nobody@127.0.0.1:1/none' } } }).$extends(keepDeletedRecords).$extends({
  query: { $allModels: { $allOperations: async ({ model, operation, args }) => { asked.push([model, operation, args]); return null; } } }
});
const clientName = (name) => name[0].toLowerCase() + name.slice(1);
const ask = async (model, operation, args) => { asked.length = 0; await db[clientName(model)][operation](args); assert.equal(asked.length, 1); return asked[0]; };

/** The rule as it was before the client's extension, word for word in what it does. Changing it is a decision */
function before(model, operation, args = {}) {
  if (!['User', 'organizations', 'projects', 'participants', 'courses', 'events', 'training_recipients', 'instructors'].includes(model)) return [model, operation, args];
  const data = { deletedAt: 'now', ...(['User', 'courses'].includes(model) && { isActive: false }) };
  if (operation === 'delete') return [model, 'update', { ...args, data }];
  if (operation === 'deleteMany') return [model, 'updateMany', { ...args, data }];
  if (!/^(find|count|aggregate|groupBy)/.test(operation) || args.where?.deletedAt !== undefined) return [model, operation, args];
  return [model, operation, { ...args, where: { ...args.where, deletedAt: null } }];
}
const withoutTime = ([model, operation, args]) => [model, operation, args?.data?.deletedAt instanceof Date ? { ...args, data: { ...args.data, deletedAt: 'now' } } : args];

const QUESTIONS = [
  ...['findUnique', 'findUniqueOrThrow'].flatMap((operation) => [{ where: { id: 1 } }, { where: { id: 1, deletedAt: {} }, select: { id: true } }, { where: { id: 1, AND: [{ deletedAt: null }] } }].map((args) => [operation, args])),
  ...['findFirst', 'findFirstOrThrow', 'findMany', 'count'].flatMap((operation) => [undefined, {}, { where: { id: 1 } }, { where: { deletedAt: undefined } }, { where: { deletedAt: null } }, { where: { deletedAt: { not: null } } }, { where: { OR: [{ deletedAt: { not: null } }] }, orderBy: { id: 'asc' }, take: 2 }].map((args) => [operation, args])),
  ['aggregate', { _count: { id: true } }], ['aggregate', { _count: { id: true }, where: { deletedAt: {} } }], ['groupBy', { by: ['id'], orderBy: { id: 'asc' } }],
  ['delete', { where: { id: 1 }, select: { id: true } }], ['delete', { where: { id: 1, deletedAt: null } }], ['deleteMany', undefined], ['deleteMany', { where: { id: { in: [1, 2] } } }],
  ['update', { where: { id: 1 }, data: {} }], ['updateMany', { where: { id: 1 }, data: {} }], ['updateMany', { data: {} }], ['upsert', { where: { id: 1 }, create: {}, update: {} }], ['create', { data: {} }], ['createMany', { data: [] }]
];

test('the same questions as before, for every model and every way to ask', async () => {
  let count = 0;
  for (const { name: model } of Prisma.dmmf.datamodel.models) {
    for (const [operation, args] of QUESTIONS) {
      const given = structuredClone(args);
      assert.deepEqual(withoutTime(await ask(model, operation, args)), before(model, operation, args), `${model}.${operation} ${JSON.stringify(args)}`);
      assert.deepEqual(args, given, 'what the caller holds is left alone');
      count += 1;
    }
  }
  assert.ok(count > 3000, String(count));
});

test('a lookup without an id is refused: the database gets it as it is', async () => {
  for (const model of MARKED_MODELS) assert.deepEqual(await ask(model, 'findUnique', { where: { id: undefined } }), [model, 'findUnique', { where: { id: undefined, deletedAt: null } }]);
});

test('the models whose deleted records stay', () => {
  assert.deepEqual([...MARKED_MODELS].sort(), ['User', 'courses', 'events', 'instructors', 'organizations', 'participants', 'projects', 'training_recipients'], 'A new model with deletedAt: its deleted records stay from now on, and aren\'t found. Is that meant?');
});

test('an organization is marked, not removed, and so is what the owner console deletes with it', async () => {
  for (const [model, operation] of [['organizations', 'delete'], ['User', 'deleteMany']]) {
    const [, asks, { data }] = await ask(model, operation, { where: { id: 'x' } });
    assert.match(asks, /^update/);
    assert.ok(data.deletedAt instanceof Date && Date.now() - data.deletedAt < 5000);
  }
});

test('a sub-organization, and every other model without the mark, is really deleted', async () => {
  for (const model of ['sub_organizations', 'curriculums', 'event_attendees']) assert.equal((await ask(model, 'delete', { where: { id: 1 } }))[1], 'delete');
});

test('the shared client has it, and is made once', async () => {
  delete globalThis.prisma;
  const { default: shared } = await import('../../src/lib/prisma.js');
  assert.equal(globalThis.prisma, shared);
  assert.equal(typeof shared.$use, 'undefined', 'an extended client');
  const args = [];
  const last = shared.$extends({ query: { $allModels: { $allOperations: ({ args: given }) => { args.push(given); return []; } } } });
  await last.projects.findMany();
  assert.equal(args.length, 1);
});
