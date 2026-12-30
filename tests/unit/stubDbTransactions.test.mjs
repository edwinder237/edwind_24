// Run with: node --test tests/unit/stubDbTransactions.test.mjs
// The test database's transactions behave like Prisma's: a failed
// transaction undoes its own writes (through tx, or in its list), and not
// writes made through the database itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { model, transaction } from '../helpers/stubDb.mjs';

function buildDb() {
  const db = { items: model([{ id: 1, name: 'one' }, { id: 2, name: 'two' }]), logs: model([]) };
  db.$transaction = transaction(db);
  return db;
}
const names = (db) => db.items.rows.map((r) => `${r.id}:${r.name}`);

test('a failed transaction undoes every kind of write made through tx', async () => {
  const db = buildDb();
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.items.update({ where: { id: 1 }, data: { name: 'changed' } });
    await tx.items.updateMany({ where: { id: 2 }, data: { name: 'changed' } });
    await tx.items.create({ data: { name: 'new' } });
    await tx.items.createMany({ data: [{ name: 'a' }, { name: 'b' }] });
    await tx.items.delete({ where: { id: 1 } });
    await tx.items.deleteMany({ where: { id: 2 } });
    throw new Error('stopped');
  }), /stopped/);
  assert.deepEqual(names(db), ['1:one', '2:two']);
});

test('a failed list transaction undoes its operations', async () => {
  const db = buildDb();
  const failing = { then: (onDone, onError) => Promise.reject(new Error('stopped')).then(onDone, onError) };
  await assert.rejects(db.$transaction([
    db.items.update({ where: { id: 1 }, data: { name: 'changed' } }),
    db.items.create({ data: { name: 'new' } }),
    failing,
  ]), /stopped/);
  assert.deepEqual(names(db), ['1:one', '2:two']);
});

test('a write made through the database itself inside a transaction is not undone', async () => {
  const db = buildDb();
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.items.update({ where: { id: 1 }, data: { name: 'through tx' } });
    await db.items.update({ where: { id: 2 }, data: { name: 'outside' } });
    throw new Error('stopped');
  }), /stopped/);
  assert.deepEqual(names(db), ['1:one', '2:outside'], 'only the tx write is undone');
});

test('a successful transaction keeps its writes; an operation a test replaced is used through tx', async () => {
  const db = buildDb();
  await db.$transaction(async (tx) => {
    await tx.items.create({ data: { name: 'kept' } });
  });
  assert.deepEqual(names(db), ['1:one', '2:two', '1002:kept']);

  db.logs.create = async () => { throw new Error('replaced'); };
  await assert.rejects(db.$transaction(async (tx) => tx.logs.create({ data: {} })), /replaced/);
});
