// Run with: node --test tests/unit/trainingDays.test.mjs
// Another number of training days in a curriculum's plan: the days that stay keep all they hold, also what the page
// doesn't show, and filled days go only after a question. The page is the real one, the network a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, shown, press } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const day = (dayNumber, own, modules = []) => ({ dayNumber, dayTitle: null, dayDescription: null, date: null, modules, ...own });
const PLAN = {
  id: 3, totalDays: 4,
  days: [
    day(1, { dayTitle: 'Welcome', dayDescription: 'Who is who', date: '2027-02-01T12:00:00.000Z' }, [{ id: 1, moduleId: 11, courseId: 1, customTitle: 'First' }]),
    day(2, {}, [{ id: 2, moduleId: 12, courseId: 1, customTitle: 'Second' }]),
    day(3, { date: '2027-02-03T12:00:00.000Z' }),
    day(4, { dayTitle: 'Day 4' })
  ]
};
let saved;
const answers = {
  fetchSingle: { success: true, curriculum: { id: 7, title: 'Made up', curriculum_courses: [], curriculum_topics: [], supportActivities: [] } },
  getCurriculumAssessments: { success: true, assessmentsByCourse: [] },
  fetch: { success: true, data: [PLAN] }
};
globalThis.fetch = async (request) => {
  const name = new URL(request.url ?? request, 'http://made-up.test').pathname.split('/').pop();
  if (name === 'update') { saved = await request.json(); return Response.json({ success: true, data: PLAN }); }
  return Response.json(answers[name] ?? []);
};

const field = () => shown('TextField').find(({ type }) => type === 'number');
const type = (value) => act(async () => field().onChange({ target: { value } }));
const leave = () => act(async () => field().onBlur());
const question = () => shown('DialogTitle').map(({ children }) => children).find((title) => /^Keep only/.test(title));
const save = async () => {
  await act(async () => shown('Button').find((button) => button['data-save-button']).onClick());
  return saved.days.map(({ dayTitle, dayDescription, date, modules }) => [dayTitle, dayDescription, date, modules.map(({ title }) => title)]);
};
const open = async (t) => {
  await drawInApp(t, 'pages/curriculums/edit/[id].js', { id: '7' });
  await act(async () => shown('Tabs')[0].onChange({}, 3));
  assert.equal(field().value, 4);
};
const KEPT = [
  ['Welcome', 'Who is who', '2027-02-01T12:00:00.000Z', ['First']],
  ['Day 2', null, null, ['Second']],
  ['Day 3', null, '2027-02-03T12:00:00.000Z', []]
];
const EMPTY = (number) => [`Day ${number}`, undefined, undefined, []];

test('more days: typing 12 doesn\'t take the plan down to one day on its way', async (t) => {
  await open(t);
  await type('1');
  assert.equal(field().value, '1', 'what is typed is in the field');
  await type('12');
  await leave();
  assert.equal(question(), undefined);
  assert.deepEqual((await save()).slice(0, 5), [...KEPT, ['Day 4', null, null, []], EMPTY(5)]);
  assert.deepEqual([saved.totalDays, saved.days.length], [12, 12]);
});

test('fewer days: an empty one goes at once, filled ones after a question', async (t) => {
  await open(t);
  await type('3');
  assert.deepEqual(await save(), KEPT);

  await type('1');
  await leave();
  assert.equal(question(), 'Keep only one day?');
  assert.ok(shown('Typography').some(({ children }) => children === 'What is in day 2 and day 3 is taken out of the plan too.'));
  await press('Keep all days');
  assert.deepEqual([question(), field().value], [undefined, 3]);

  await type('2');
  await act(async () => field().onKeyDown({ key: 'Enter', preventDefault() {} }));
  assert.equal(question(), 'Keep only 2 days?');
  await press('Remove');
  assert.deepEqual(await save(), KEPT.slice(0, 2));
});

test('an empty field or a 0 is no number of days', async (t) => {
  await open(t);
  for (const value of ['', '0', '-3']) {
    await type(value);
    await leave();
    assert.deepEqual([question(), field().value], [undefined, 4], value);
  }
});
