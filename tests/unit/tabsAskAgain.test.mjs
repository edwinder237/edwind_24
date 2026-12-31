// Run with: node --test tests/unit/tabsAskAgain.test.mjs
// Opening a tab of a project. What a colleague changed must be seen, so an old answer is asked for
// again; going back and forth between tabs must not ask the database for the same thing each time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const asked = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url).pathname.split('/').pop();
  asked.push(name);
  return Response.json(name === 'fetchParticipantsDetails' ? [] : { success: true, data: { projectInfo: { id: 7 }, groups: [], events: [] } });
};

// The smallest document React can work in: nothing is drawn, only the tabs' own questions are looked at
const node = (props) => ({ childNodes: [], style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, ...props });
const document = node({ nodeType: 9, nodeName: '#document', activeElement: null });

test('a tab asks again when its answer is older than a minute, not before', async (t) => {
  const { store } = await load('store/index.js');
  const { projectApi, TAB_ASKS_AFTER } = await load('store/api/projectApi.js');
  const { useNormalizedEvents } = await load('sections/apps/project-manager/Poject-page/Agenda-tab/features/events/hooks/useNormalizedEvents.js');
  const { useNormalizedGroups } = await load('sections/apps/project-manager/Poject-page/Groups/hooks/useNormalizedGroups.js');
  t.after(() => { store.dispatch(projectApi.util.resetApiState()); });
  assert.equal(TAB_ASKS_AFTER, 60);

  globalThis.window = globalThis;
  globalThis.document = document;
  globalThis.HTMLIFrameElement = class {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { Provider } = require('react-redux');
  const { act } = React;

  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const wait = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((done) => { setTimeout(done, 1); }); });
  // Opens a tab, closes it, and says what it asked for
  const open = async (useTab) => {
    asked.length = 0;
    const Tab = () => { useTab(7); return null; };
    const root = createRoot(node({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document }));
    await act(async () => { root.render(React.createElement(Provider, { store }, React.createElement(Tab))); });
    await wait();
    await act(async () => { root.unmount(); });
    return asked.toSorted();
  };
  const BOTH = ['fetchParticipantsDetails', 'fetchProjectAgenda'];

  assert.deepEqual(await open(useNormalizedEvents), BOTH); // nothing is saved yet
  t.mock.timers.tick(30_000);
  assert.deepEqual(await open(useNormalizedGroups), []);
  t.mock.timers.tick(31_000);
  assert.deepEqual(await open(useNormalizedGroups), BOTH);
  assert.deepEqual(await open(useNormalizedEvents), []); // the other tab has just asked
  t.mock.timers.tick(61_000);
  assert.deepEqual(await open(useNormalizedEvents), BOTH);
});

test('every tab says how old its answers may be', () => {
  const page = new URL('../../src/sections/apps/project-manager/Poject-page/', import.meta.url);
  // Per file: each question it asks with the options `refetchOnMountOrArgChange: <value>`
  const found = {};
  for (const file of readdirSync(page, { recursive: true }).filter((name) => name.endsWith('.js'))) {
    const code = readFileSync(new URL(file, page), 'utf8');
    for (const [, name, rest] of code.matchAll(/ use(?:Get)(\w+)Query\(([^;]*?)\);/g)) {
      const value = /refetchOnMountOrArgChange: (\w+)/.exec(rest)?.[1];
      if (value && value !== 'false') (found[value] ??= []).push(`${name} · ${file}`);
    }
  }
  assert.deepEqual(found.TAB_ASKS_AFTER.sort(), [
    'DailyTrainingNotes · Overview-tab/DailyNotes.js',
    'GroupCurriculums · Groups/GroupCurriculumWidget.js',
    'NeedsAnalysis · Overview-tab/ModernOverviewTab.js',
    'ProjectAgenda · Agenda-tab/features/events/dialogs/AddEventDialog.js',
    'ProjectAgenda · Agenda-tab/features/events/hooks/useNormalizedEvents.js',
    'ProjectAgenda · Agenda-tab/views/calendar/FullCalendarMonthViewCQRS.js',
    'ProjectAgenda · Agenda-tab/views/calendar/FullCalendarWeekViewCQRS.js',
    'ProjectAgenda · Groups/hooks/useNormalizedGroups.js',
    'ProjectAgenda · Overview-tab/ModernOverviewTab.js',
    'ProjectAssessments · Assessments-tab/index.js',
    'ProjectChecklist · Project-Checklist-tab/index.js',
    'ProjectParticipants · Agenda-tab/features/events/hooks/useNormalizedEvents.js',
    'ProjectParticipants · Groups/hooks/useNormalizedGroups.js',
    'ProjectParticipants · Overview-tab/ModernOverviewTab.js',
    'ProjectParticipants · Participants/components/ParticipantsTable/ParticipantsTable.js'
  ]);
  // Always asked again: the settings, because their form is saved as a whole, and one person's assessments
  assert.deepEqual(found.true.filter((one) => !/FullCalendar(Week|Month)View\.js$/.test(one)).sort(), [ // those two are not used
    'ParticipantAssessments · Participant-Dialog/ParticipantDetailsDrawer.js',
    'ProjectSettings · Settings-tab/hooks/useProjectSettings.js'
  ]);
});
