// Run with: node --test tests/unit/scheduleWithItsFocus.test.mjs
// A schedule that shows the focus of the days, and an invitation, which always does, are neither made nor sent when it
// couldn't be read. The screen is the real one, the network a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, load, press, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const SCREEN = 'sections/apps/project-manager/Poject-page/Agenda-tab/features/scheduling/components/ScheduleExport.js';
const SESSION = { id: 3, title: 'Session', start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T16:00:00.000Z', event_groups: [] };
const FOCUS = { '2027-01-05': 'Listening' };
const made = [];
let isFocusThere;
globalThis.fetch = async (request, init) => {
  const name = new URL(String(request.url ?? request), 'http://made-up.test').pathname.split('/').pop();
  if (name === 'daily-focus') return isFocusThere ? Response.json([{ date: '2027-01-05', focus: 'Listening' }, { date: '2027-01-06', focus: '' }]) : Response.json({ error: 'No' }, { status: 500 });
  if (!/trainer-schedule|send-calendar-invites/.test(name)) return Response.json({});
  const { action = 'invite', dailyFocusData } = JSON.parse(init.body);
  made.push([action, dailyFocusData]);
  return Response.json({ success: true, html: '<p>The schedule</p>', recipients: [], summary: { successCount: 1 } });
};
const notices = () => shown('Alert').map(({ children }) => children);
const isOff = (words) => shown('Button').find(({ children }) => children === words).disabled;
const switchOf = (words) => shown('FormControlLabel').find(({ label }) => label?.props?.children === words || label === words).control.props;
const { store } = await load('store/index.js');
const { setAgendaData } = await load('store/reducers/project/agenda.js');
store.dispatch(setAgendaData({ groups: [{ id: 5, groupName: 'Morning', participants: [] }] }));
store.dispatch({ type: 'user/fetchUser/fulfilled', payload: { email: 'somebody@made-up.test' } });
const draw = async (t) => {
  made.length = 0;
  isFocusThere = false;
  t.mock.method(console, 'error', () => {});
  await drawInApp(t, SCREEN, { id: '7' }, { projectEvents: [SESSION], projectTitle: 'Made up' });
  assert.deepEqual(made.splice(0), [['preview', {}]], 'without the focus, as it opens, nobody has to ask for it');
};

test('the schedule to print: not made without the focus that it should show', async (t) => {
  await draw(t);
  await act(async () => switchOf('Show Focus of the Day').onChange({ target: { checked: true } }));
  assert.deepEqual([made, notices(), shown('iframe').length], [[], ["The focus of the days couldn't be loaded, so the schedule was not made. Please try again."], 0]);
  assert.equal(isOff('Print'), true, 'the one without it is not there to be printed');
  await press('Download PDF');
  assert.deepEqual(made, []);

  isFocusThere = true;
  await act(async () => shown('Alert')[0].action.props.onClick());
  assert.deepEqual([made, notices(), isOff('Print')], [[['preview', FOCUS]], [], false]);
});

test('the schedule by email', async (t) => {
  await draw(t);
  await act(async () => switchOf('Show Focus of the Day').onChange({ target: { checked: true } }));
  const send = () => press('Send Email');
  await send();
  assert.ok(notices().some((words) => /couldn't be loaded, so the schedule was not sent/.test(words)), notices().join(' | '));
  assert.deepEqual(made, []);
  isFocusThere = true;
  await send();
  assert.deepEqual(made, [['send', FOCUS]]);
});

test('the invitations', async (t) => {
  await draw(t);
  await press('Send Invites');
  await act(async () => shown('Checkbox')[0].onChange());
  const send = () => act(async () => shown('Button').at(-1).onClick());
  await send();
  assert.deepEqual([made, notices()], [[], ["The focus of the days couldn't be loaded, so no invitation was sent. Please try again."]]);
  isFocusThere = true;
  await send();
  assert.deepEqual(made, [['invite', FOCUS]]);
});

for (const button of ['Download PDF', 'Print']) {
  test(`"${button}": the whole schedule in a window of its own, with the print dialog. A blocked window is said, with a second try`, async (t) => {
    await draw(t);
    const written = [];
    let asked = 0;
    const theirs = { document: { write: (page) => written.push(page), close() {} }, print() { asked += 1; } };
    let isAllowed = false;
    globalThis.window.open = () => (isAllowed ? theirs : null);
    t.after(() => { delete globalThis.window.open; });
    const isBusy = () => isOff('Print');
    await press(button);
    assert.deepEqual([notices(), isBusy()], [['Your browser blocked the window with the schedule. Allow pop-up windows for this page, then try again.'], false]);

    isAllowed = true;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const after = (ms) => act(async () => t.mock.timers.tick(ms));
    await act(async () => shown('Alert')[0].action.props.onClick());
    assert.deepEqual([notices(), written.length, made, isBusy()], [[], 1, [], true]);
    assert.match(written[0], /The schedule/);
    theirs.onload();
    await after(800);
    assert.deepEqual([asked, isBusy()], [1, false]);
    await after(5000);
    assert.equal(asked, 1, 'once');

    // The pictures don't come: printed without them. And not when the window was closed meanwhile
    await press(button);
    await after(4000);
    assert.deepEqual([asked, isBusy()], [2, false]);
    await press(button);
    theirs.closed = true;
    await after(4000);
    assert.deepEqual([asked, isBusy()], [2, false]);
  });
}
