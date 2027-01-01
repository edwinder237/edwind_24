// Run with: node --test tests/unit/searchFails.test.mjs
// A search that fails says so, and can be tried again. The search window is the real one, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, load, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const { default: axios } = await load('utils/axios.js');
const asked = [];
axios.defaults.adapter = (config) => new Promise((resolve, reject) => {
  config.retryCount = config.maxRetries; // it asks twice more by itself, seconds later: here this was the last time
  const answer = (status, data) => (status === 200
    ? resolve({ status, data, headers: {}, config })
    : reject(Object.assign(new Error('failed'), { config, response: status && { status, data, headers: {}, config } })));
  asked.push({ question: new URL(config.url, 'http://made-up.test').searchParams.get('q'), answer: (...args) => act(async () => answer(...args)) });
});

const FOUND = { success: true, results: { projects: [], courses: [], curriculums: [], participants: [] } };
const GENERAL = 'The results couldn\'t be loaded. This is usually temporary. Please try again.';
const words = () => shown('Typography').map(({ children }) => [children].flat().join('')).filter((text) => /result|search|characters/i.test(text));
const type = async (value) => {
  await act(async () => shown('InputBase')[0].onChange({ target: { value } }));
  await act(() => new Promise((done) => { setTimeout(done, 350); })); // the search waits until nobody types
};
const open = (t) => drawInApp(t, 'components/CommandPalette/index.js', {}, { open: true, onClose() {} });

test('no connection, a failure of the server, and a refusal', async (t) => {
  await open(t);
  await type('made up');
  await asked.at(-1).answer(0);
  assert.deepEqual(words(), [GENERAL]);
  await press('Try again');
  assert.deepEqual([asked.at(-1).question, words()], ['made up', []], 'asked once more, and nothing is said meanwhile');
  await asked.at(-1).answer(500, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
  assert.deepEqual(words(), [GENERAL]);
  await press('Try again');
  await asked.at(-1).answer(400, { error: 'The search is too long', code: 'VALIDATION_ERROR' });
  assert.deepEqual(words(), ['The search is too long']);
  await press('Try again');
  await asked.at(-1).answer(200, FOUND);
  assert.deepEqual(words(), ['No results found for "made up"']);
});

test('a failure of an earlier search isn\'t said of the one on the screen', async (t) => {
  await open(t);
  await type('first');
  const first = asked.at(-1);
  await type('second');
  await asked.at(-1).answer(200, FOUND);
  await first.answer(500, {});
  assert.deepEqual(words(), ['No results found for "second"']);
});

test('an emptied field is at rest, also when its last search is still on its way', async (t) => {
  await open(t);
  await type('made up');
  assert.equal(shown('CircularProgress').length, 1);
  await type('');
  await asked.at(-1).answer(500, {});
  assert.deepEqual([shown('CircularProgress').length, words()], [0, ['Start typing to search...']]);
});
