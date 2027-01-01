// Run with: node --test tests/unit/unsavedPlan.test.mjs
// Whoever changed a curriculum's plan and leaves is asked before it is lost, whatever they changed and from any tab.
// The page is the real one, the network a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const PLAN = { id: 3, totalDays: 2, days: [1, 2].map((dayNumber) => ({ dayNumber, modules: [{ id: dayNumber, moduleId: 10 + dayNumber, courseId: 1, customTitle: 'Made up' }] })) };
const answers = {
  fetchSingle: { success: true, curriculum: { id: 7, title: 'Made up', curriculum_courses: [], curriculum_topics: [], supportActivities: [] } },
  getCurriculumAssessments: { success: true, assessmentsByCourse: [] },
  fetch: { success: true, data: [PLAN] }
};
let save; // how the server answers a save
let saved;
globalThis.fetch = async (request) => {
  const name = new URL(request.url ?? request, 'http://made-up.test').pathname.split('/').pop();
  if (name === 'update') { saved = await request.json(); return save(); }
  return Response.json(answers[name] ?? []);
};

const went = [];
const on = new Map();
const events = { on: (name, listener) => on.set(name, listener), off: (name, listener) => on.get(name) === listener && on.delete(name), emit() {} };
/** As Next.js does it: a listener that throws keeps the page */
const push = async (address) => { try { on.get('routeChangeStart')?.(address); went.push(address); } catch { /* it stays */ } };
const goTo = (address) => act(() => push(address));
const isAsked = () => shown('DialogTitle').some(({ children }) => [children].flat().includes('Unsaved Changes'));
const tab = (index) => act(async () => shown('Tabs')[0].onChange({}, index));
const open = async (t) => {
  went.length = 0;
  saved = null;
  save = async () => Response.json({ success: true, data: PLAN });
  await drawInApp(t, 'pages/curriculums/edit/[id].js', { id: '7' }, {}, { events, push });
  await tab(3);
};
const notes = () => shown('TextField').find(({ placeholder }) => placeholder === 'Notes...');
const write = (value) => act(async () => notes().onChange({ target: { value } }));

const CHANGES = {
  'a note': () => write('Bring paper'),
  'another number of days': () => act(async () => shown('TextField').find(({ type }) => type === 'number').onChange({ target: { value: '3' } })),
  'rows deleted together': async () => {
    await act(async () => shown('Checkbox').at(-1).onChange({ target: { checked: true } }));
    await press('Delete Selected');
  }
};

test('nothing changed: nobody is asked', async (t) => {
  await open(t);
  await goTo('/courses');
  assert.deepEqual([isAsked(), went], [false, ['/courses']]);
});

for (const [change, make] of Object.entries(CHANGES)) {
  test(`${change}: asked on the way to another page, from another tab too`, async (t) => {
    await open(t);
    await make();
    await tab(1);
    assert.equal(isAsked(), false, 'another tab loses nothing');
    await goTo('/courses');
    assert.deepEqual([isAsked(), went], [true, []]);
    await press('Discard');
    assert.deepEqual([isAsked(), went, saved], [false, ['/courses'], null]);
  });
}

test('"Save & Continue" saves from any tab, and goes on only when it was saved', async (t) => {
  await open(t);
  await write('Bring paper');
  await tab(1);
  save = async () => Response.json({ error: 'Made-up refusal', code: 'VALIDATION_ERROR' }, { status: 400 });
  await goTo('/courses');
  await press('Save & Continue');
  assert.deepEqual([isAsked(), went], [false, []], 'refused: the page stays');
  save = async () => Response.json({ success: true, data: PLAN });
  await goTo('/courses');
  await press('Save & Continue');
  assert.deepEqual([isAsked(), went, saved.days[0].modules[0].notes], [false, ['/courses'], 'Bring paper']);
});

test('what is typed while the plan is being saved isn\'t saved yet', async (t) => {
  await open(t);
  await write('Bring paper');
  let answer;
  save = () => new Promise((done) => { answer = () => done(Response.json({ success: true, data: PLAN })); });
  await act(async () => { shown('Button').find((button) => button['data-save-button']).onClick(); await new Promise((done) => { setTimeout(done, 20); }); });
  await write('Bring paper and pens');
  await act(async () => { answer(); await new Promise((done) => { setTimeout(done, 20); }); });
  await goTo('/courses');
  assert.equal(isAsked(), true);
});

test('the browser\'s own back: the address is the page\'s again when it stays', async (t) => {
  await open(t);
  await write('Bring paper');
  const [here, own, put] = [globalThis.location.href, history.pushState, []];
  t.after(() => { globalThis.location.href = here; history.pushState = own; });
  history.pushState = (_state, _title, address) => put.push(address);
  globalThis.location.href = 'http://made-up.test/curriculums';
  await goTo('/curriculums');
  await press('Stay');
  assert.deepEqual([isAsked(), put], [false, [here]]);
});
