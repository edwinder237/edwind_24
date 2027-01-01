// Run with: node --test tests/unit/loadWhenOpened.test.mjs
// A part of a page that is loaded when it is opened. When it can't be loaded, the person reads that, and isn't left
// with an empty place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { React, act, load, drawScreen, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');
const { default: loadWhenOpened } = await load('components/loadWhenOpened.js');
const { Typography } = createRequire(import.meta.url)('@mui/material');
const words = () => shown('Typography').map(({ children }) => children).join(' ');
const Part = ({ name }) => React.createElement(Typography, null, `The part of ${name}`);

test('it is asked for when it is shown, and once', async (t) => {
  let asked = 0;
  const Opened = loadWhenOpened(async () => { asked += 1; return { default: Part }; });
  assert.equal(asked, 0);
  await drawScreen(t, React.createElement(Opened, { name: 'Ada' }));
  assert.equal(shown('Loader').length, 0, 'it waited, and has gone');
  await drawScreen(t, React.createElement(Opened, { name: 'Bo' }));
  assert.deepEqual([asked, words()], [1, 'The part of Ada The part of Bo']);
});

test('not loaded: it says so, and it can be tried again or the page reloaded', async (t) => {
  let isThere = false;
  const Opened = loadWhenOpened(async () => { if (!isThere) throw new Error('Loading chunk 7 failed'); return { default: Part }; });
  await drawScreen(t, React.createElement(Opened, { name: 'Ada' }));
  assert.match(words(), /couldn't be loaded.*updated/);

  let reloads = 0;
  const own = globalThis.location;
  t.after(() => { globalThis.location = own; });
  globalThis.location = { reload: () => { reloads += 1; } };
  await press('Reload the page');
  assert.equal(reloads, 1);

  await press('Try again');
  assert.match(words(), /couldn't be loaded/, 'still not there');
  isThere = true;
  await press('Try again');
  await act(async () => {});
  assert.equal(words(), 'The part of Ada');
});

test('no screen swallows that a part of it couldn\'t be loaded', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const swallowing = globSync('src/**/*.js', { cwd: root }).filter((file) => /import\([^)]*\)\s*\.catch\(/.test(readFileSync(root + file, 'utf8')));
  assert.deepEqual(swallowing, []);
});
