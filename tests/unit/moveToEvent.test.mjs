// Run with: node --test tests/unit/moveToEvent.test.mjs
// A person is moved to another session from their own window, after a question. The screen is the real one, the network a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { React, act, load, drawInApp, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const person = { id: 'p1', firstName: 'Ada', lastName: 'Made-up' };
const on = (attendance_status = 'scheduled') => [{ id: 1, enrolleeId: 41, attendance_status, enrollee: { id: 41, participant: person } }];
const event = (id, title, day, event_attendees = [], more = {}) =>
  ({ id, title, start: `2027-01-0${day}T15:00:00.000Z`, end: `2027-01-0${day}T16:00:00.000Z`, course: { id: 1 }, event_groups: [], event_attendees, ...more });
let agenda;
let asked = [];
let answer;
globalThis.fetch = async (request, init) => {
  const { url, method } = request.url ? request : { url: request, method: init?.method ?? 'GET' };
  const name = new URL(url, 'http://made-up.test').pathname.split('/').pop();
  if (name === 'fetchProjectAgenda') return Response.json({ success: true, data: agenda });
  if (method === 'GET' || name !== 'move-participant-between-events') return Response.json({});
  asked.push(JSON.parse(await request.text()));
  return answer();
};
const { store } = await load('store/index.js');
const { projectApi } = await load('store/api/projectApi.js');
const rest = () => act(() => new Promise((done) => { setTimeout(done, 30); }));
const wordsIn = (children) => React.Children.toArray(children).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const texts = () => shown('Typography').map(({ children }) => wordsIn(children));
const moveButtons = () => shown('Tooltip').filter(({ title }) => title === 'Move to another event').map(({ children }) => children.props.children.props);
const choices = () => shown('MenuItem').map(({ children, onClick }) => ({ title: children?.props?.primary, onClick })).filter(({ title }) => title);
const draw = async (t, events, groups = []) => {
  agenda = { projectInfo: { id: 7 }, events, groups, participants: [] };
  asked = [];
  store.dispatch(projectApi.util.resetApiState());
  t.mock.method(console, 'error', () => {});
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Participant-Dialog/ParticipantDetailsDrawer.js', { id: '7' }, { open: true, onClose() {}, participant: { ...person, projectParticipantId: 41 }, projectId: 7 });
  await rest();
};

test('the other sessions to choose from, those of the same course first, and nothing is moved before the question', async (t) => {
  await draw(t, [event(1, 'Here', 4, on()), event(2, 'Other course', 5, [], { course: { id: 9 } }), event(3, 'Later', 7), event(4, 'Sooner', 6)]);
  assert.equal(moveButtons().length, 1);
  await act(async () => moveButtons()[0].onClick({ currentTarget: {} }));
  assert.deepEqual(choices().map(({ title }) => title), ['Sooner', 'Later', 'Other course']);
  await act(async () => choices()[1].onClick());
  assert.ok(texts().includes('Move Ada Made-up from Here to Later?'), texts().join(' | '));
  assert.deepEqual(asked, []);

  answer = () => Response.json({ error: 'The made-up reason.', code: 'VALIDATION_ERROR' }, { status: 400 });
  await press('Move');
  await rest();
  assert.deepEqual([store.getState().snackbar.message, texts().includes('Move Ada Made-up from Here to Later?')], ['The made-up reason.', true], 'the question stays');

  answer = () => { agenda = { ...agenda, events: [event(1, 'Here', 4), event(3, 'Later', 7, on())] }; return Response.json({ success: true, message: 'Moved, says the server' }); };
  await press('Move');
  await rest();
  assert.deepEqual(asked.at(-1), { participantId: 41, fromEventId: 1, toEventId: 3, projectId: 7 });
  assert.equal(store.getState().snackbar.message, 'Moved, says the server');
  assert.deepEqual([texts().some((text) => text.startsWith('Move Ada')), texts().includes('Here'), texts().includes('Later')], [false, false, true]);
});

test('what is recorded at the session stays there, and the question says so', async (t) => {
  await draw(t, [event(1, 'Here', 4, on('present')), event(3, 'Later', 7)]);
  await act(async () => moveButtons()[0].onClick({ currentTarget: {} }));
  await act(async () => choices()[0].onClick());
  assert.ok(texts().includes('"present" is recorded at Here. That stays, and so they stay there too.'), texts().join(' | '));
});

test('a session of their group that they were taken off isn\'t one of theirs', async (t) => {
  const groups = [{ id: 5, groupName: 'Morning', participants: [{ participant: { participant: person } }] }];
  const ofGroup = { event_groups: [{ groupId: 5 }] };
  await draw(t, [event(1, 'Came with the group', 4, on(), ofGroup), event(2, 'Taken off', 5, [], ofGroup)], groups);
  assert.deepEqual([texts().includes('Came with the group'), texts().includes('Taken off')], [true, false]);
  assert.ok(texts().includes('Morning'));
});

test('more than four sessions: the rest is one press away', async (t) => {
  await draw(t, [1, 2, 3, 4, 5, 6].map((id) => event(id, `Session ${id}`, id, on())));
  assert.equal(moveButtons().length, 4);
  await press('Show all 6 events');
  assert.equal(moveButtons().length, 6);
});
