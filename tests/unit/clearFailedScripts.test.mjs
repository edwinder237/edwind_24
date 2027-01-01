// Run with: node --test tests/unit/clearFailedScripts.test.mjs
// The script tag of a file that didn't come is taken out of the page: a part that needs the same file later would
// wait for it in vain.
import test from 'node:test';
import assert from 'node:assert/strict';

const listeners = [];
globalThis.window = { addEventListener: (...all) => listeners.push(all) };
await import('../../src/utils/clearFailedScripts.js');
const failed = (tagName, src) => { let isGone = false; listeners[0][1]({ target: { tagName, src, remove: () => { isGone = true; } } }); return isGone; };

test('it hears of files that failed, which don\'t bubble up to the window', () => {
  assert.deepEqual(listeners.map(([type, , capture]) => [type, capture]), [['error', true]]);
});

test('only the app\'s own scripts are taken away', () => {
  assert.equal(failed('SCRIPT', 'https://app.example/_next/static/chunks/9808-96.js'), true);
  assert.equal(failed('SCRIPT', 'https://maps.example/api.js'), false);
  assert.equal(failed('LINK', undefined), false);
  assert.equal(failed('IMG', 'https://app.example/_next/static/chunks/a.png'), false);
  assert.doesNotThrow(() => listeners[0][1]({ target: globalThis.window, message: 'an error in the code' }));
});
