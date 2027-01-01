// Run with: node --test tests/unit/newProjectWindow.test.mjs
// The window for a new project covers the whole screen of a phone, and its code is loaded when it opens. When that
// fails, there is still a way out of it. The screen is the real one, without a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { act, load, drawInApp, press, shown } = require('../helpers/drawnScreen.cjs');
const LIST = 'sections/apps/project-manager/projects-list';
const { store } = await load('store/index.js');
store.dispatch({ type: 'user/fetchUser/fulfilled', payload: { id: 1, email: 'somebody@made-up.test', role: 'owner', permissions: ['*:*'] } });
globalThis.fetch = async () => Response.json([]);
const open = () => shown('Dialog').filter((dialog) => dialog.open).length;
const words = () => shown('Typography').map(({ children }) => children).flat().join(' ');
const rest = () => act(() => new Promise((done) => { setTimeout(done, 20); }));

test('its code doesn\'t come: the window says so, and can be closed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { default: axios } = await load('utils/axios.js');
  axios.defaults.adapter = async (config) => ({ status: 200, data: [], headers: {}, config });
  let isGone = true;
  for (const name of ['AddProject', 'AddProjectDialog']) {
    const file = fileURLToPath(new URL(`../../src/${LIST}/${name}.js`, import.meta.url));
    if (existsSync(file)) require.cache[file] = { id: file, filename: file, loaded: true, get exports() { if (isGone) throw new Error('Loading chunk 7 failed'); return { __esModule: true, default: () => null }; } };
  }
  await drawInApp(t, `${LIST}/ProjectsList.js`);
  await rest();
  await press('Add Project');
  await rest();
  assert.match(words(), /This part couldn't be loaded/);
  assert.equal(open(), 1);
  await press('Close');
  assert.equal(open(), 0);
  // And once it is there, it opens
  await press('Add Project');
  isGone = false;
  await press('Try again');
  await rest();
  assert.doesNotMatch(words(), /couldn't be loaded/);
});

test('closed beside the window: at once, and with something typed only after asking', async (t) => {
  for (const name of ['AddProject', 'AddProjectDialog']) delete require.cache[fileURLToPath(new URL(`../../src/${LIST}/${name}.js`, import.meta.url))];
  const file = fileURLToPath(new URL(`../../src/${LIST}/AddProject.js`, import.meta.url));
  let form;
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { __esModule: true, default: (props) => { form = props; return null; } } };
  let closes = 0;
  await drawInApp(t, `${LIST}/AddProjectDialog.js`, {}, { open: true, project: null, onClose: () => { closes += 1; } });
  const beside = () => act(async () => shown('Dialog')[0].onClose({}, 'backdropClick'));
  await act(async () => form.getStateChange(true));
  await beside();
  assert.deepEqual([closes, form.triggerCloseConfirmation], [0, true], 'the form asks');
  await act(async () => form.onCloseConfirmationHandled());
  assert.equal(form.triggerCloseConfirmation, false);
  await act(async () => form.onCancel());
  assert.equal(closes, 1);
  await beside();
  assert.equal(closes, 2, 'nothing typed since');
});
