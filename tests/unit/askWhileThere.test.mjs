// Run with: node --test tests/unit/askWhileThere.test.mjs
// What a page asks by itself, it asks only while somebody is there (utils/signInUse.js): one forgotten tab kept the
// database awake day and night. Time, the tab and the person are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const { askWhileThere, noteUse, THERE } = await import('../../src/utils/signInUse.js');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
let asked;
let told;
let isCounted;
let heard;
let stop;
const on = (name, listener) => { (heard[name] ??= new Set()).add(listener); };
const off = (name, listener) => heard[name]?.delete(listener);
const fire = (name, event) => { for (const listener of [...(heard[name] ?? [])]) listener(event); };
const act = (name = 'pointermove', isTrusted = true) => fire(name, { isTrusted });
const show = (isShown) => { window.document.visibilityState = isShown ? 'visible' : 'hidden'; fire('visibilitychange'); };
/** Minute by minute, and what somebody does in each */
const pass = (t, ms, inEach = () => {}) => { for (let gone = 0; gone < ms; gone += MINUTE) { inEach(); t.mock.timers.tick(MINUTE); } };

test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1e12 });
  [asked, told, isCounted, heard] = [0, 0, true, {}];
  globalThis.window = { addEventListener: on, removeEventListener: off, document: { visibilityState: 'visible', addEventListener: on, removeEventListener: off } };
  noteUse({ isCounted: () => isCounted, tell: async () => { told += 1; } });
  stop = askWhileThere(() => { asked += 1; });
});
test.afterEach(() => { stop(); delete globalThis.window; });

test('a hidden tab asks nothing for 8 hours, and neither does a shown one that nobody touches', (t) => {
  assert.equal(THERE, 5 * MINUTE);
  show(false);
  pass(t, 8 * HOUR);
  assert.equal(asked, 0);
  show(true); // somebody looks, and leaves it open
  assert.equal(asked, 1, 'at once: the last time was 8 hours ago');
  pass(t, 8 * HOUR);
  assert.equal(asked, 1);
});

test('opened in the background, it asks nothing either', (t) => {
  stop();
  window.document.visibilityState = 'hidden';
  stop = askWhileThere(() => { asked += 1; });
  pass(t, 8 * HOUR);
  assert.equal(asked, 0);
});

test('a sign of use in a tab that counts as hidden comes back, and asks nothing', (t) => {
  let other = 0;
  const stopOther = askWhileThere(() => { other += 1; });
  show(false);
  pass(t, 10 * MINUTE); // both wait
  act();
  act('keydown');
  assert.deepEqual([asked, other], [0, 0]);
  show(true);
  assert.deepEqual([asked, other], [1, 1], 'both wait on, until the tab is shown');
  stopOther();
});

test('while somebody works, every five minutes', (t) => {
  pass(t, HOUR, act);
  assert.equal(asked, 12);
  // Something in another tab, and back within the five minutes: as if they had stayed
  show(false);
  pass(t, 2 * MINUTE);
  show(true);
  assert.equal(asked, 12);
  pass(t, 3 * MINUTE);
  assert.equal(asked, 13);
});

test('somebody who comes back gets an answer at once, and only one', (t) => {
  pass(t, 3 * HOUR);
  assert.equal(asked, 0);
  act('keydown', false);
  assert.equal(asked, 0, 'a script is nobody');
  act();
  act('pointerdown');
  assert.equal(asked, 1);
  pass(t, 10 * MINUTE, act);
  assert.equal(asked, 3);
});

test('not under the window that asks to sign in again, and not any more once it is stopped', (t) => {
  isCounted = false;
  pass(t, HOUR, act);
  assert.equal(asked, 0);
  isCounted = true;
  act();
  assert.equal(asked, 1);
  stop();
  pass(t, HOUR, act);
  show(false);
  show(true);
  assert.equal(asked, 1);
});

test('what the page asks, or a look at it, is no use for the sign-in', (t) => {
  for (let i = 0; i < 10; i += 1) { show(false); pass(t, 6 * MINUTE); show(true); }
  assert.equal(asked, 10);
  assert.equal(told, 0);
});

test('nothing else asks by itself', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const files = globSync('src/**/*.js', { cwd: root }).filter((file) => !/^src\/(pages\/api|lib)\//.test(file));
  const found = files.filter((file) => /pollingInterval:(?!\s*0\b)/.test(readFileSync(root + file, 'utf8')));
  // No screen shows this one
  assert.deepEqual(found, ['src/sections/apps/project-manager/Poject-page/Agenda-tab/features/participants/components/ParticipantManagementRTK.js']);
  const header = readFileSync(`${root}src/layout/MainLayout/Header/HeaderContent/Notification.js`, 'utf8');
  assert.match(header, /useEffect\(\(\) => askWhileThere\(refetch\), \[refetch\]\);/);
});
