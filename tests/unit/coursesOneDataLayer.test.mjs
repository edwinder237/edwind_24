// Run with: node --test tests/unit/coursesOneDataLayer.test.mjs
// The courses screens read their data through the shared cache only (M7.3, issue #255): the old courses
// store is gone, and no screen reads it or a store slice named after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const files = (folder) => readdirSync(folder).flatMap((name) => {
  const path = join(folder, name);
  return statSync(path).isDirectory() ? files(path) : /\.js$/.test(name) ? [path] : [];
});

test('the old courses store is gone', async () => {
  assert.equal(existsSync(`${SRC}store/reducers/courses.js`), false);
  const { store } = await load('store/index.js');
  assert.equal('courses' in store.getState(), false);
});

test('no screen reads it', () => {
  const readers = files(SRC).filter((file) => /reducers\/courses['"]|\bstate\.courses\b|\bstore\.courses\b/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(readers.map((file) => file.slice(SRC.length)), []);
});
