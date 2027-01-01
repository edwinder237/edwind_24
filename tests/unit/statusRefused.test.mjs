// Run with: node --test tests/unit/statusRefused.test.mjs
// A project's dashboard says why its status can't be changed. The page's part is the real one, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const GENERAL = 'Failed to update project status';
const answers = [
  ['the server refuses', () => Response.json({ error: 'Not found', code: 'NOT_FOUND', message: 'Project not found' }, { status: 404 }), 'Project not found'],
  ['the server fails', () => Response.json({ error: 'Something', code: 'INTERNAL_ERROR' }, { status: 500 }), GENERAL],
  ['there is no connection', () => { throw new TypeError('fetch failed'); }, GENERAL],
  ['it works', () => Response.json({ project: { projectStatus: 'completed' } }), 'Project status updated to Completed']
];

for (const [when, answer, said] of answers) {
  test(`when ${when}: ${said}`, async (t) => {
    globalThis.fetch = async () => answer();
    // Without a number the page asks the server for nothing else
    const store = await drawInApp(t, 'sections/apps/project-manager/Poject-page/Project-Dashboard/ProjectDashboard.js', {}, { project: { title: 'Made up', projectStatus: 'planning' }, styles: { progressBar: {} } });
    await act(async () => shown('Chip').find(({ label }) => label === 'Planning').onClick({ currentTarget: {} }));
    await act(async () => shown('MenuItem').find(({ children }) => children === 'Completed').onClick());
    assert.equal(store.getState().snackbar.message, said);
  });
}
