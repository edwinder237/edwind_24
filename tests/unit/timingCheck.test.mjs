// The timing check (tests/timing) fills a database and asks the routes that read. These tests hold its limits: this
// machine only, and never part of the app. The times themselves are taken by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changes } from '../timing/changes.mjs';
import { REQUESTS } from '../timing/requests.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOCAL = 'postgresql://postgres@127.0.0.1:5432/postgres';
const run = (args, env = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });

for (const [script, ...args] of [['data.mjs'], ['take.mjs', 'before']]) {
  test(`${script} stops at once when the database is not on this machine, and uses no other address`, () => {
    const elsewhere = run([`tests/timing/${script}`, ...args], { TEST_DATABASE_URL: 'postgresql://user:hunter2@db.example.test/app' });
    assert.notEqual(elsewhere.status, 0);
    assert.match(elsewhere.stderr, /not a plain address on this machine.*Nothing was written/);
    assert.doesNotMatch(elsewhere.stdout + elsewhere.stderr, /hunter2|db\.example\.test/);
    const own = run([`tests/timing/${script}`, ...args], { DATABASE_URL: LOCAL });
    assert.notEqual(own.status, 0);
    assert.match(own.stderr, /Set TEST_DATABASE_URL/);
  });
}

test('every route it asks is there, with that method', () => {
  for (const [name, requests] of Object.entries(REQUESTS)) {
    const file = `${ROOT}src/pages/api/${name}.js`;
    assert.ok(existsSync(file), name);
    for (const { method } of Object.values(requests)) assert.match(readFileSync(file, 'utf8'), new RegExp(`\\b${method}\\b\\s*[:(]`), `${name} ${method}`);
  }
});

test('no file of the app mentions it', () => {
  const files = readdirSync(`${ROOT}src`, { recursive: true }).filter((name) => /\.[cm]?[jt]sx?$/.test(name));
  assert.ok(files.length > 500, `files read (${files.length})`);
  assert.deepEqual(files.filter((name) => /tests\/timing|edwind_timing/.test(readFileSync(`${ROOT}src/${name}`, 'utf8'))), []);
});

test('the comparison names another answer, more questions and clearly more time, also when only the later runs are slow', () => {
  const one = { status: 200, size: 10, questions: 5, first: 20, later: 20, slowest: { ms: 15, query: 'SELECT 1' } };
  const compare = (now, old = one) => changes({ a: old }, { a: { ...one, ...now } });
  assert.deepEqual(compare({}), []);
  assert.deepEqual(compare({ first: 23, later: 18, questions: 4 }), [], 'a tenth more is the same');
  assert.deepEqual(compare({ first: 4, later: 4 }, { ...one, first: 1, later: 1 }), [], 'and so are 3 ms');
  assert.deepEqual(compare({ status: 500, size: 2 }), ['a: answers 500, before 200', 'a: an answer of 2 characters, before 10']);
  assert.deepEqual(compare({ questions: 6 }), ['a: 6 questions, before 5']);
  assert.deepEqual(compare({ later: 60 }), ['a: SLOWER from the 6th time on, 20 ms and later 60, before 20 and 20. Its slowest question, 15 ms: SELECT 1']);
  assert.match(compare({ first: 60, later: 60 })[0], /^a: SLOWER, 60 ms/);
  assert.deepEqual(compare({ first: 8, later: 8 }), ['a: faster, 8 ms and later 8, before 20 and 20']);
  assert.deepEqual(changes({}, { b: one }), [], 'a request the older set does not have');
});
