// Run with: node --test tests/unit/browserTooOld.test.mjs
// The sentence for a browser too old for the app (lib/browser/tooOld.js): the little script shows it by feature,
// and only then. It runs here in a made-up window, once like a browser of today and once with a feature taken away.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { TOO_OLD_CHECK, TOO_OLD_ID, TOO_OLD_SENTENCE } from '../../src/lib/browser/tooOld.js';

/** Runs the check in a window of its own; `take` removes features first. Returns the box and the error listener. */
function run(take = () => {}) {
  const box = { hidden: true };
  const listeners = [];
  const window = {
    CSS: { supports: () => true },
    document: { getElementById: (id) => (id === TOO_OLD_ID ? box : null) },
    addEventListener: (type, listener) => listeners.push({ type, listener })
  };
  const context = vm.createContext(window);
  window.window = window;
  // The features as the made-up window's own, so that one can be taken away
  vm.runInContext('Object.hasOwn = Object.hasOwn; structuredClone = function () {};', context);
  take(context);
  vm.runInContext(TOO_OLD_CHECK, context);
  const onError = listeners.find(({ type }) => type === 'error')?.listener;
  return { box, window, onError };
}

test('in a browser of today the sentence stays hidden', () => {
  const { box, onError } = run();
  assert.equal(box.hidden, true);
  assert.equal(typeof onError, 'function');
});

test('each missing feature shows it', () => {
  for (const missing of ['delete Object.hasOwn', 'delete Array.prototype.findLast', 'delete Array.prototype.at', 'structuredClone = undefined', 'CSS = undefined']) {
    const { box } = run((context) => vm.runInContext(missing, context));
    assert.equal(box.hidden, false, missing);
  }
});

test('a script of the app that the browser cannot read shows it, before the app has started only', () => {
  const unreadable = { filename: 'https://example.test/_next/static/chunks/a.js', message: 'SyntaxError: Unexpected token', error: null };
  const before = run();
  before.onError(unreadable);
  assert.equal(before.box.hidden, false);

  const started = run();
  started.window.next = { version: 'x' };
  started.onError(unreadable);
  assert.equal(started.box.hidden, true, 'an error after the start is the app\'s own, not the browser\'s age');

  const other = run();
  other.onError({ filename: 'https://maps.example.test/api.js', message: 'SyntaxError: x' });
  other.onError({ filename: 'https://example.test/_next/static/chunks/a.js', message: 'TypeError: x is undefined' });
  assert.equal(other.box.hidden, true);
});

test('the page shell carries the hidden sentence and the check, and the check is written for old browsers', () => {
  const shell = readFileSync(new URL('../../src/pages/_document.js', import.meta.url), 'utf8');
  assert.match(shell, /id=\{TOO_OLD_ID\}[^>]*hidden/);
  assert.match(shell, /__html: TOO_OLD_CHECK/);
  assert.match(TOO_OLD_SENTENCE, /update/);
  // No arrows, no let or const, no template strings, no ?. in what an old browser has to read
  assert.doesNotMatch(TOO_OLD_CHECK, /=>|\blet\b|\bconst\b|`|\?\./);
});
