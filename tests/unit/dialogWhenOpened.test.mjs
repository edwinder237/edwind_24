// Run with: node --test tests/unit/dialogWhenOpened.test.mjs
// A part that is a dialog itself, loaded the first time it opens (dialogWhenOpened in components/loadWhenOpened.js).
// When it can't be loaded, the message is a dialog too, that the person can close. Made-up parts, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, load, drawScreen, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');
const { dialogWhenOpened } = await load('components/loadWhenOpened.js');
const { Typography } = createRequire(import.meta.url)('@mui/material');
const words = () => shown('Typography').map(({ children }) => children).join(' ');
const buttons = () => shown('Button').map(({ children }) => children);
const Part = ({ open, name }) => (open ? React.createElement(Typography, null, `The dialog of ${name}`) : null);

/** A page with the dialog, that opens and closes it as the timeline does */
async function page(t, Opened) {
  let setOpen;
  let closes = 0;
  const Page = () => {
    const [open, set] = React.useState(false);
    setOpen = set;
    return React.createElement(Opened, { open, name: 'Ada', onClose: () => { closes += 1; set(false); } });
  };
  await drawScreen(t, React.createElement(Page));
  return { open: (value) => act(async () => setOpen(value)), closes: () => closes };
}

test('nothing is asked for before it opens; then it stays, closed or open', async (t) => {
  let asked = 0;
  const Opened = dialogWhenOpened(async () => { asked += 1; return { default: Part }; });
  const { open } = await page(t, Opened);
  assert.deepEqual([asked, words(), shown('Loader').length], [0, '', 0], 'not asked for, nothing drawn');
  await open(true);
  await act(async () => {});
  assert.deepEqual([asked, words()], [1, 'The dialog of Ada']);
  await open(false);
  assert.deepEqual([asked, words()], [1, ''], 'closed: still there, drawn closed');
  await open(true);
  assert.deepEqual([asked, words()], [1, 'The dialog of Ada'], 'not asked for again');
});

test('not loaded: a dialog says so, it can be closed, and "Try again" brings the part', async (t) => {
  let isThere = false;
  const Opened = dialogWhenOpened(async () => { if (!isThere) throw new Error('Loading chunk 7 failed'); return { default: Part }; });
  const { open, closes } = await page(t, Opened);
  await open(true);
  await act(async () => {});
  assert.match(words(), /couldn't be loaded.*updated/);
  assert.deepEqual(shown('Dialog').map((dialog) => dialog.open), [true]);
  assert.deepEqual(buttons(), ['Reload the page', 'Try again', 'Close']);

  await press('Close');
  assert.deepEqual([closes(), shown('Dialog').map((dialog) => dialog.open)], [1, [false]], 'closed with the page\'s own onClose');

  await open(true);
  isThere = true;
  await press('Try again');
  await act(async () => {});
  assert.deepEqual([words(), shown('Dialog').length], ['The dialog of Ada', 0]);
});

test('a part that is not a dialog keeps its look: no dialog around the message, no "Close"', async (t) => {
  const { default: loadWhenOpened } = await load('components/loadWhenOpened.js');
  const Opened = loadWhenOpened(async () => { throw new Error('Loading chunk 7 failed'); });
  await drawScreen(t, React.createElement(Opened));
  assert.deepEqual([shown('Dialog').length, buttons()], [0, ['Reload the page', 'Try again']]);
});
