// Run with: node --test tests/unit/scriptGuard.test.mjs
// Scripts in scripts/ take their inputs when run, hold no identities, use the
// shared Prisma client where converted, and a script that changes data runs
// only when the operator names the database host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseArgs, databaseTarget, checkWriteTarget } = require('../../scripts/lib/scriptGuard.cjs');

const ENV = { DATABASE_URL: 'postgresql://someone:secret@db.example.test:5432/appdb?sslmode=require' };

test('arguments are read as --name=value and --flag', () => {
  assert.deepEqual(parseArgs(['--confirm-host=db.example.test', '--dry-run', 'stray', '--title=a=b']), {
    'confirm-host': 'db.example.test',
    'dry-run': true,
    title: 'a=b',
  });
});

test('the target names host and database, never the credentials', () => {
  assert.deepEqual(databaseTarget(ENV), { host: 'db.example.test', database: 'appdb' });
  assert.equal(databaseTarget({}), null);
  assert.equal(databaseTarget({ DATABASE_URL: 'not a url' }), null);
  const refused = checkWriteTarget({ args: {}, env: ENV });
  assert.doesNotMatch(refused.message, /someone|secret/);
});

test('a script that changes data needs the matching host', () => {
  assert.equal(checkWriteTarget({ args: {}, env: ENV }).ok, false);
  assert.equal(checkWriteTarget({ args: { 'confirm-host': 'other.example.test' }, env: ENV }).ok, false);
  assert.equal(checkWriteTarget({ args: { 'confirm-host': true }, env: ENV }).ok, false);
  assert.equal(checkWriteTarget({ args: { 'confirm-host': 'db.example.test' }, env: {} }).ok, false);
  const ok = checkWriteTarget({ args: { 'confirm-host': 'db.example.test' }, env: ENV });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.target, { host: 'db.example.test', database: 'appdb' });
});

const scriptsDir = new URL('../../scripts/', import.meta.url);
const scripts = (await readdir(scriptsDir)).filter((f) => f.endsWith('.js'));
const source = async (file) => readFile(new URL(file, scriptsDir), 'utf8');
const WRITES = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw/;

test('every script that changes data stops first unless the host is confirmed', async () => {
  for (const file of scripts) {
    const text = await source(file);
    if (!WRITES.test(text)) continue;
    const guardAt = text.indexOf('guardWrites()');
    assert.ok(guardAt !== -1, `${file} changes data but has no guard`);
    const clientAt = Math.min(
      ...['new PrismaClient(', 'getPrisma()'].map((s) => text.indexOf(s)).filter((i) => i !== -1)
    );
    assert.ok(guardAt < clientAt, `${file} guards before it creates its database client`);
  }
});

test('no script holds an identity or a fixed project name', async () => {
  const patterns = [
    /user_[0-9A-Z]{20,}/,
    /org_[0-9A-Z]{20,}/,
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[a-z]{2,}/,
    /'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/,
    /title: '[^']+'\s*\}?\s*$/m,
  ];
  for (const file of scripts) {
    const text = await source(file);
    for (const pattern of patterns) {
      assert.doesNotMatch(text, pattern, `${file} matches ${pattern}`);
    }
  }
});

test('the kept scripts use the shared Prisma client and never $disconnect', async () => {
  for (const file of ['seed-subscription-plans.js', 'sync-workos-organizations.js', 'check-organizations.js']) {
    const text = await source(file);
    assert.match(text, /getPrisma\(\)/, `${file} uses the shared client`);
    assert.doesNotMatch(text, /new PrismaClient\(/, `${file} creates no client of its own`);
    assert.doesNotMatch(text, /\$disconnect/, `${file} does not disconnect`);
  }
});
