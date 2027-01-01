// Run with: node --test tests/unit/terminateInOneRequest.test.mjs
// Terminating somebody in their own window is one request: their status and their leaving the project, or neither.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, load, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const person = { id: 'p1', firstName: 'Ada', lastName: 'Made-up', participantStatus: 'active' };
const changes = [];
let answer;
globalThis.fetch = async (request, init) => {
  const { url, method } = request.url ? request : { url: request, method: init?.method ?? 'GET' };
  const name = new URL(url, 'http://made-up.test').pathname.split('/').pop();
  if (name === 'fetchProjectAgenda') return Response.json({ success: true, data: { projectInfo: { id: 7 }, events: [], groups: [], participants: [] } });
  if (name === 'get-status') return Response.json({ participantStatus: 'active' });
  if (!/updateParticipant|delete/.test(name)) return Response.json({});
  changes.push([name, JSON.parse(request.url ? await request.text() : init.body)]);
  return answer();
};
const wordsIn = (children) => React.Children.toArray(children).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const rest = () => act(() => new Promise((done) => { setTimeout(done, 30); }));

test('refused: nothing happened, and the window says why. Done: they are out of the project, and it closes', async (t) => {
  const { store } = await load('store/index.js');
  const { participantAdded } = await load('store/entities/participantsSlice.js');
  store.dispatch(participantAdded({ id: 41, participant: person }));
  t.mock.method(console, 'error', () => {});
  globalThis.window.confirm = () => true;
  let closed = 0;
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Participant-Dialog/ParticipantDetailsDrawer.js', { id: '7' }, { open: true, onClose: () => { closed += 1; }, participant: { ...person, projectParticipantId: 41 }, projectId: 7 });
  await rest();
  const terminate = async () => {
    await act(async () => shown('Chip').find(({ label, onClick }) => label === 'Active' && onClick).onClick({ currentTarget: {} }));
    await act(async () => shown('MenuItem').find(({ children }) => wordsIn(children) === 'Terminated').onClick());
    await rest();
  };
  const now = () => [closed, store.getState().snackbar.message, Boolean(store.getState().participants.entities[41])];

  answer = () => Response.json({ error: 'The made-up reason.', code: 'NOT_FOUND' }, { status: 404 });
  await terminate();
  assert.deepEqual(now(), [0, 'The made-up reason.', true]);

  answer = () => Response.json({ message: 'Updated', removedFromProject: { projectId: 7 } });
  await terminate();
  assert.deepEqual(now(), [1, 'Participant terminated and removed from project', false]);
  assert.deepEqual(changes, Array(2).fill(['updateParticipant', { participantId: 'p1', updates: { participantStatus: 'terminated' }, projectId: 7 }]));
});
