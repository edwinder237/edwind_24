// Run with: node --test tests/unit/notSavedStays.test.mjs
// What the server refuses stays on the screen the way it was typed or chosen, with the reason, and can be saved again.
// The screens are the real ones, the network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, act, load, drawInApp, drawScreen, press, shown } = require('../helpers/drawnScreen.cjs');

const REASON = 'The made-up reason.';
const refusal = (reason = REASON) => Response.json({ success: false, error: reason, message: reason, code: 'VALIDATION_ERROR' }, { status: 400 });
let asked = []; // the changes only: [name, body]
let answer; // how the server answers a change
const reads = {}; // what it gives to read
globalThis.fetch = async (request, init) => {
  const { url, method } = request.url ? request : { url: request, method: init?.method ?? 'GET' };
  const name = new URL(url, 'http://made-up.test').pathname.split('/').pop();
  if (method === 'GET' || name === 'fetchSingle') return Response.json(reads[name] ?? {});
  const text = request.url ? await request.text() : init.body;
  const body = text ? JSON.parse(text) : method;
  asked.push([name, body]);
  return answer(name, body);
};
const { store } = await load('store/index.js');
const said = () => store.getState().snackbar.message;
const { openSnackbar } = await load('store/reducers/snackbar.js');
test.beforeEach((t) => {
  t.mock.method(console, 'error', () => {});
  asked = [];
  answer = () => refusal();
  store.dispatch(openSnackbar({ open: false, message: '' }));
});
const rest = () => act(() => new Promise((done) => { setTimeout(done, 20); }));
const textOf = ({ children }) => React.Children.toArray(children).filter((child) => /string|number/.test(typeof child)).join('');
const texts = () => shown('Typography').map(textOf);
const typeIn = (field, value) => act(async () => field.onChange({ target: { value } }));
const iconsIn = (children) => React.Children.toArray(children).map(({ type, props }) => `${type?.displayName} ${iconsIn(props?.children)}`).join(' ');
const wordsIn = (children) => React.Children.toArray(children).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const inApp = (part) => React.createElement(require('react-redux').Provider, { store }, part);

test('the title of a module stays in its field until it is saved, and is saved once', async (t) => {
  const { default: ModuleCard } = await load('components/ModuleCard.js');
  const saves = [];
  const cancelled = [];
  const module = { id: 5, title: 'Before', isEditing: true, activities: [] };
  await drawScreen(t, React.createElement(ModuleCard, {
    module, index: 0, onUpdateTitle: (_id, title) => new Promise((done) => { saves.push({ title, done: (isSaved) => act(async () => done(isSaved)) }); }), onCancelEdit: (id) => cancelled.push(id)
  }));
  const field = () => shown('TextField')[0];
  await typeIn(field(), 'Typed');
  await act(async () => { field().onKeyDown({ key: 'Enter' }); field().onBlur(); });
  assert.equal(saves.length, 1, 'Enter and leaving the field come together');
  await saves[0].done(false);
  assert.equal(field()?.value, 'Typed');
  await act(async () => { field().onBlur(); });
  await saves[1].done(true);
  assert.deepEqual([saves.length, shown('TextField').length, cancelled], [2, 0, []]);
});

test('a new topic that was refused is back in the field, and the chosen ones are not made again', async (t) => {
  const { default: TagsPicker } = await load('sections/apps/project-manager/projects-list/tagsPicker.js');
  reads.topics = [];
  let held = ['CHOSEN BEFORE']; // not in the list of topics any more
  await drawScreen(t, inApp(React.createElement(TagsPicker, { value: held, handleTagsChange: (titles) => { held = titles; } })));
  const field = () => shown('Autocomplete')[0];
  await act(async () => field().onChange({}, ['CHOSEN BEFORE', 'Typed']));
  assert.deepEqual([asked.map(([, { title }]) => title), field().inputValue, held, said()], [['TYPED'], 'Typed', ['CHOSEN BEFORE'], `"Typed" was not added. ${REASON}`]);
  answer = () => Response.json({ id: 9, title: 'TYPED' });
  await act(async () => field().onChange({}, ['CHOSEN BEFORE', 'Typed']));
  assert.deepEqual(held, ['CHOSEN BEFORE', 'TYPED']);
});

test('several groups at once: those that were not added stay in the window, and the others are not added twice', async (t) => {
  const { useGroupSubmission } = await load('sections/apps/project-manager/Poject-page/Groups/hooks/useGroupSubmission.js');
  const added = [];
  const closed = [];
  let save;
  const add = async ({ groupName }) => { if (groupName === 'Evening' && !closed.now) throw { error: REASON }; added.push(groupName); };
  const Window = () => { save = useGroupSubmission(null, true, [], add, () => closed.push('closed')).handleSubmit; return null; };
  await drawScreen(t, inApp(React.createElement(Window)));
  let values = { groupNames: ['Morning', 'Evening', 'Night'], bulkChipColor: '#123456' };
  const form = { setSubmitting() {}, setValues: (next) => { values = next; } };
  await act(async () => save(values, form));
  assert.deepEqual([added, values.groupNames, closed.length], [['Morning', 'Night'], ['Evening'], 0]);
  assert.equal(said(), `2 of 3 groups added. Not added: Evening. ${REASON}`);
  closed.now = true;
  await act(async () => save(values, form));
  assert.deepEqual([added, closed.length], [['Morning', 'Night', 'Evening'], 1]);
  assert.match(said(), /successfully/);
});

test('a person is moved to another group in one change', async (t) => {
  const { participantsReceived } = await load('store/entities/participantsSlice.js');
  const { groupsReceived } = await load('store/entities/groupsSlice.js');
  const person = (id, firstName) => ({ id, participantId: `p${id}`, participant: { id: `p${id}`, firstName, lastName: 'Made-up' } });
  const groups = [{ id: 1, groupName: 'Morning', participants: [{ participantId: 31, id: 31 }, { participantId: 32, id: 32 }] }, { id: 2, groupName: 'Evening', participants: [] }];
  store.dispatch(participantsReceived([person(31, 'Ada'), person(32, 'Bo')]));
  store.dispatch(groupsReceived(groups));
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Groups/GroupDetails.js', {}, { Group: groups[1], projectId: 7 });
  await act(async () => shown('MainCard').find(({ title }) => title === 'Enrolled').secondary.props.onClick());
  await act(async () => shown('FormControlLabel')[0].control.props.onChange({ target: { checked: true } }));
  const row = (name) => shown('Box').find(({ onClick, children }) => onClick && wordsIn(children).includes(name));
  for (const name of ['Ada', 'Bo']) await act(async () => row(name).onClick());
  await act(async () => shown('FormControl')[0].children.props.onChange({ target: { value: 'move' } }));
  answer = (_name, body) => (body.participantId === 31 ? refusal() : Response.json({ success: true }));
  await press('Move 2 to Group');
  await rest();
  assert.deepEqual(asked.map(([name, { participantId, fromGroupId, toGroupId }]) => [name, participantId, fromGroupId, toGroupId]), [31, 32].map((id) => ['move-participant-between-groups', id, 1, 2]), 'nobody is taken out first');
  assert.equal(said(), `Not moved: Ada Made-up. ${REASON}`);
  assert.ok(texts().includes('1 participant selected'), 'who was not moved stays chosen');
});

test('the last step of a module that was not recorded can be finished again', async (t) => {
  const { default: axios } = await load('utils/axios.js');
  const own = axios.defaults.adapter;
  t.after(() => { axios.defaults.adapter = own; });
  let status = 400;
  axios.defaults.adapter = async (config) => {
    config.retryCount = config.maxRetries;
    const response = { status, data: status === 200 ? { success: true } : { error: REASON, message: REASON, code: 'VALIDATION_ERROR' }, headers: {}, config };
    if (status === 200) return response;
    throw Object.assign(new Error('refused'), { config, response });
  };
  const done = [];
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Agenda-tab/features/modules/components/VerticalLinearStepper.js', {}, {
    activities: [{ id: 1, title: 'Only one' }], eventId: 3, moduleId: 4, moduleIndex: 0, onComplete: () => done.push('completed'), onReset: () => done.push('reset')
  });
  await press('Mark Complete');
  assert.deepEqual([shown('Stepper')[0].activeStep, done, said()], [0, [], REASON]);
  status = 200;
  await press('Mark Complete');
  assert.deepEqual([shown('Stepper')[0].activeStep, done], [1, ['completed']]);
  status = 400;
  await press('Reset');
  assert.deepEqual([shown('Stepper')[0].activeStep, done, said()], [1, ['completed'], REASON], 'not taken back: it is still recorded');
});

test('the agenda: the focus of a day and the times of a session stay as typed, also while the agenda draws itself', async (t) => {
  const project = { id: 7, title: 'Made up' };
  const { projectApi } = await load('store/api/projectApi.js');
  await store.dispatch(projectApi.util.upsertQueryData('getProjectSettings', 7, { settings: { timezone: 'America/Toronto' } }));
  const session = { id: 3, title: 'Session', start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T16:00:00.000Z', event_groups: [], event_attendees: [] };
  await drawInApp(t, 'sections/apps/project-manager/Poject-page/Agenda-tab/views/timeline/AgendaTimeline.js', { id: '7' }, { project, events: [session], onEventSelect() {} });
  await rest();
  const search = () => shown('TextField').find(({ placeholder }) => placeholder === 'Search events...');
  /** The agenda draws itself again when somebody opens its search or leaves it */
  const drawAgain = async () => {
    const before = Boolean(search());
    await act(async () => (before ? search().onKeyDown({ key: 'Escape' }) : shown('Tooltip').find(({ title }) => title === 'Search events').children.props.onClick()));
    assert.notEqual(Boolean(search()), before);
  };

  await act(async () => shown('Typography').find((one) => textOf(one) === '+ Add focus of the day').onClick({ stopPropagation() {} }));
  const focus = () => shown('TextField').find(({ placeholder }) => placeholder === 'Enter focus of the day...');
  await typeIn(focus(), 'Typed');
  await act(async () => { focus().onKeyDown({ key: 'Enter' }); focus().onBlur(); });
  await rest();
  assert.deepEqual([asked.length, focus()?.value, said()], [1, 'Typed', REASON]);
  await drawAgain();
  assert.equal(focus()?.value, 'Typed');
  answer = () => Response.json({ success: true });
  await act(async () => { focus().onKeyDown({ key: 'Enter' }); });
  await rest();
  assert.deepEqual([focus(), texts().includes('Focus: Typed')], [undefined, true]);

  // Emptied, it is taken away
  const openFocus = (words) => act(async () => shown('Typography').find((one) => textOf(one) === words).onClick({ stopPropagation() {} }));
  const leaveItEmpty = async () => { await typeIn(focus(), ''); await act(async () => { focus().onBlur(); }); await rest(); };
  await openFocus('Focus: Typed');
  answer = () => refusal();
  await leaveItEmpty();
  assert.deepEqual([asked.at(-1), focus()?.value, said()], [['daily-focus', 'DELETE'], '', REASON]);
  answer = () => Response.json({ message: 'Deleted' });
  await leaveItEmpty();
  assert.deepEqual([asked.at(-1), focus(), texts().includes('+ Add focus of the day')], [['daily-focus', 'DELETE'], undefined, true]);
  const before = asked.length;
  await openFocus('+ Add focus of the day');
  await leaveItEmpty();
  assert.deepEqual([asked.length, focus()], [before, undefined], 'nothing was there, nothing is asked');

  const times = () => shown('TextField').filter(({ type }) => type === 'time').map(({ value }) => value);
  await act(async () => shown('Stack').find(({ onClick, children }) => onClick && /AccessTime/.test(iconsIn(children))).onClick({ stopPropagation() {} }));
  assert.deepEqual(times(), ['10:00', '11:00']);
  await typeIn(shown('TextField').find(({ type }) => type === 'time'), '10:30');
  answer = () => refusal();
  await press('Save');
  await rest();
  await drawAgain();
  assert.deepEqual([asked.at(-1)[0], times(), said()], ['db-update-event', ['10:30', '11:00'], REASON]);
  answer = () => Response.json({ success: true });
  await press('Save');
  await rest();
  assert.deepEqual(times(), []);
});

test('the topics of a curriculum are only saved when all of them are known', async (t) => {
  reads.fetchSingle = { success: true, curriculum: { id: 7, title: 'Made up', curriculum_courses: [{ courseId: 1, course: { id: 1, title: 'Made up' } }], curriculum_topics: [{ topic: { id: 1, title: 'KEPT' } }, { topic: { id: 2, title: 'GONE' } }], supportActivities: [] } };
  reads.topics = [{ id: 1, title: 'KEPT' }];
  await drawInApp(t, 'pages/curriculums/edit/[id].js', { id: '7' });
  await rest();
  const own = globalThis.fetch;
  t.after(() => { globalThis.fetch = own; });
  const choose = (titles) => act(async () => { await shown('Autocomplete').find(({ id }) => id === 'topics-picker').onChange({}, titles); });
  await choose(['GONE', 'KEPT']);
  await press('Save Topics');
  await rest();
  assert.deepEqual([asked, said()], [[], 'Not in your list of topics any more: GONE. Take it out and save again.']);

  await choose(['KEPT']);
  globalThis.fetch = async (...question) => (String(question[0]).endsWith('/topics') ? Response.json({ error: 'Internal', code: 'INTERNAL_ERROR' }, { status: 500 }) : own(...question));
  await press('Save Topics');
  await rest();
  assert.deepEqual([asked, said()], [[], 'Failed to save topics'], 'a list that could not be read is not an empty one');

  globalThis.fetch = own;
  answer = () => Response.json({ success: true });
  await press('Save Topics');
  await rest();
  assert.deepEqual(asked, [['updateCurriculum', { id: 7, name: 'Made up', selectedTopicIds: [1] }]]);
});
