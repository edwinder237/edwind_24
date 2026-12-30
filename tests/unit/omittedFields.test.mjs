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
