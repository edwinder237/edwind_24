// Run with: node --test tests/unit/recipientsProjectStatus.test.mjs
// The projects of the training recipients, in the second tab of the list and on a recipient's own page: each with its own
// status, in the words of the rest of the app, and its dates.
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

test('its first and last day, which are kept in its settings', async (t) => {
  const store = await drawInApp(t, 'pages/project-manager/training-recipients/index.js');
  const settings = { startDate: '2027-01-05', endDate: '2027-01-07' };
  await act(async () => store.dispatch({ type: 'projects/getProjectsSuccess', payload: [{ id: 1, title: 'Made up', projectStatus: 'planning', project_settings: settings }] }));
  await act(async () => shown('Tabs')[0].onChange({}, 1));
  const textsIn = (children) => React.Children.toArray(children).flatMap(({ type, props }) => (type?.displayName === 'Typography' ? [React.Children.toArray(props.children).join('')] : textsIn(props?.children)));
  assert.deepEqual(shown('Accordion').flatMap(({ children }) => textsIn(children)).filter((text) => /^(Start|End):/.test(text)), [`Start: ${new Date(2027, 0, 5).toLocaleDateString()}`, `End: ${new Date(2027, 0, 7).toLocaleDateString()}`]);
});

test('on the recipient\'s own page: the same words, each with its colour, and one that was deleted says so', async (t) => {
  const saved = ['in_progress', 'on_hold', 'planning', 'deleted'];
  const store = await drawInApp(t, 'pages/project-manager/training-recipients/[id].js', { id: '1' });
  await act(async () => store.dispatch({ type: 'trainingRecipients/getSingleTrainingRecipientSuccess', payload: { recipient: { id: 1, name: 'Made up' }, participants: [], projects: saved.map((status, id) => ({ id, title: `Project ${id}`, status })) } }));
  await act(async () => shown('Tabs')[0].onChange({}, 1));
  assert.deepEqual(shown('Chip').slice(-4).map(({ label, color }) => [label, color]), [['In Progress', 'primary'], ['On Hold', 'warning'], ['Planning', 'info'], ['Deleted', 'default']]);
});
