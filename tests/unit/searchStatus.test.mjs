// Run with: node --test tests/unit/searchStatus.test.mjs
// The search shows a project's status in the words of its card, not as it is saved ("in_progress").
// The search window is the real one, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, load, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const SAVED = ['planning', 'scheduled', 'in_progress', 'completed', 'on_hold', 'cancelled', 'archived', 'started', 'In Progress'];
const { default: axios } = await load('utils/axios.js');
axios.defaults.adapter = async (config) => ({
  status: 200, headers: {}, config,
  data: { success: true, results: { projects: SAVED.map((projectStatus, id) => ({ id, type: 'project', title: 'Made up', projectStatus })), courses: [], curriculums: [], participants: [] } }
});

test('a project found by the search has the words of its card', async (t) => {
  await drawInApp(t, 'components/CommandPalette/index.js', {}, { open: true, onClose() {} });
  await act(async () => shown('InputBase')[0].onChange({ target: { value: 'made up' } }));
  await act(() => new Promise((done) => { setTimeout(done, 400); })); // the search waits until nobody types
  const words = shown('Chip').map(({ label }) => label).slice(-SAVED.length);
  assert.deepEqual(words, ['Planning', 'Scheduled', 'In Progress', 'Completed', 'On Hold', 'Cancelled', 'Archived', 'Planning', 'Planning']);
});
