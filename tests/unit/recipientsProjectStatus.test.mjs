// Run with: node --test tests/unit/recipientsProjectStatus.test.mjs
// The second tab of the training recipients shows each project's own status.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const STATUS = [['completed', 'Completed'], ['on_hold', 'On Hold'], ['started', 'Planning'], [null, 'Planning']];
globalThis.fetch = async () => Response.json([]);
const chipsIn = (children) => React.Children.toArray(children).flatMap(({ type, props }) => (type?.displayName === 'Chip' ? [props.label] : chipsIn(props?.children)));

test('the status of each project, and planning for one that is saved with an old word or without any', async (t) => {
  const store = await drawInApp(t, 'pages/project-manager/training-recipients/index.js');
  const projects = STATUS.map(([projectStatus], index) => ({ id: index + 1, title: `Made up ${index + 1}`, projectStatus }));
  await act(async () => store.dispatch({ type: 'projects/getProjectsSuccess', payload: projects }));
  await act(async () => shown('Tabs')[0].onChange({}, 1));
  assert.deepEqual(shown('Accordion').map(({ children }) => chipsIn(children)[0]), STATUS.map(([, label]) => label));
});
