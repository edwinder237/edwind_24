// Run with: node --test tests/unit/browserTooOld.test.mjs
// The sentence for a browser too old for the app (lib/browser/tooOld.js): the little script shows it by feature,
// and only then. It runs here in a made-up window, once like a browser of today and once with a feature taken away.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { TOO_OLD_CHECK, TOO_OLD_ID, TOO_OLD_SENTENCE } from '../../src/lib/browser/tooOld.js';

/** Runs the check in a window of its own; `take` changes it first. Returns the box and what was listened to. */
function run(take = () => {}, { codeGeneration = true } = {}) {
  const box = { hidden: true };
  const listeners = [];
  const window = {
    HTMLScriptElement: { supports: (type) => ['classic', 'module', 'importmap'].includes(type) },
    document: { getElementById: (id) => (id === TOO_OLD_ID ? box : null) },
    addEventListener: (type) => listeners.push(type)
  };
  // With codeGeneration off, eval and new Function throw, as under a page policy without 'unsafe-eval'
  const context = vm.createContext(window, { codeGeneration: { strings: codeGeneration, wasm: codeGeneration } });
  window.window = window;
  vm.runInContext('Object.hasOwn = Object.hasOwn; structuredClone = function () {};', context);
  take(context);
  vm.runInContext(TOO_OLD_CHECK, context);
  return { box, listeners };
}

test('in a browser of today the sentence stays hidden', () => {
  assert.equal(run().box.hidden, true);
});

test('it stays hidden where eval and Function are forbidden, as a page policy without unsafe-eval does', () => {
  const { box } = run(() => {}, { codeGeneration: false });
  assert.equal(box.hidden, true);
  assert.doesNotMatch(TOO_OLD_CHECK, /\beval\b|Function\(|setTimeout\(\s*['"]/);
});

test('each missing feature shows it', () => {
  const missing = [
    'HTMLScriptElement = undefined', // before Chrome 96, Firefox 94, Safari 16
    'HTMLScriptElement.supports = undefined',
    "HTMLScriptElement.supports = function (type) { return type !== 'importmap'; }", // Safari 16.0 to 16.3, Firefox 94 to 107
    'delete Object.hasOwn', 'delete Array.prototype.findLast', 'delete Array.prototype.at', 'structuredClone = undefined'
  ];
  for (const change of missing) assert.equal(run((context) => vm.runInContext(change, context)).box.hidden, false, change);
});

test('nothing but a missing feature shows it: no listener for errors, so a file that didn\'t arrive whole is not an old browser', () => {
  assert.deepEqual(run().listeners, []);
});

test('the page shell carries the hidden sentence and the check, and the check is written for old browsers', () => {
  const shell = readFileSync(new URL('../../src/pages/_document.js', import.meta.url), 'utf8');
  assert.match(shell, /id=\{TOO_OLD_ID\}[^>]*hidden/);
  assert.match(shell, /__html: TOO_OLD_CHECK/);
  assert.equal(TOO_OLD_SENTENCE, 'This browser is too old for EDWIND. Please update it, or open EDWIND in another browser.');
  // No arrows, no let or const, no template strings, no ?. in what an old browser has to read
  assert.doesNotMatch(TOO_OLD_CHECK, /=>|\blet\b|\bconst\b|`|\?\./);
});
