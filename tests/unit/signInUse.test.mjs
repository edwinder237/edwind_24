// Run with: node --test tests/unit/signInUse.test.mjs
// The page says that somebody is using the app (utils/signInUse.js): only when a person does something, and not often.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const { noteUse, TOLD } = await import('../../src/utils/signInUse.js');

let told;
let answer;
let isSignedIn;
let stop;
const act = (name, isTrusted = true) => window.dispatchEvent(new Event(name), isTrusted);
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const listeners = {};
  globalThis.window = {
    addEventListener: (name, listener) => { listeners[name] = listener; },
    removeEventListener: (name, listener) => { if (listeners[name] === listener) delete listeners[name]; },
    dispatchEvent: ({ type }, isTrusted) => listeners[type]?.({ isTrusted })
  };
  [told, answer, isSignedIn] = [0, async () => {}, true];
  stop = noteUse({ isSignedIn: () => isSignedIn, tell: () => { told += 1; return answer(); } });
});
test.afterEach(() => { delete globalThis.window; });
const pass = (t, ms) => t.mock.timers.setTime(Date.now() + ms);

test('every way to use a page is told, at most every two minutes', (t) => {
  assert.equal(TOLD.every, 120000);
  let expected = 0;
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
    act(name);
    act(name);
    assert.equal(told, ++expected, name);
    pass(t, TOLD.every - 1);
    act(name);
    assert.equal(told, expected, name);
    pass(t, 1);
  }
});

test('nothing is told when nobody does anything, when a script does it, or when nobody is signed in', (t) => {
  pass(t, 10 * TOLD.every);
  act('scroll');
  act('keydown', false);
  isSignedIn = false;
  act('keydown');
  assert.equal(told, 0);
  isSignedIn = true;
  act('keydown');
  assert.equal(told, 1, 'at once');
  stop();
  pass(t, TOLD.every);
  act('keydown');
  assert.equal(told, 1);
});

test('without an answer it is told again after a moment, not at each move', async (t) => {
  answer = async () => { throw new Error('no network'); };
  act('keydown');
  await new Promise(setImmediate);
  act('keydown');
  assert.equal(told, 1);
  pass(t, TOLD.againAfter);
  act('keydown');
  assert.equal(told, 2);
});
