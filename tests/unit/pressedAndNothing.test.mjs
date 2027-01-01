// Run with: node --test tests/unit/pressedAndNothing.test.mjs
// Every button and link does what it says, or is off and says that it isn't available yet. No page shows a state that
// nobody has read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { React, act, load, drawInApp, drawScreen, shown, press } = require('../helpers/drawnScreen.cjs');

const wordsIn = (node) => React.Children.toArray(node).map((child) => (typeof child === 'object' ? wordsIn(child.props.children) : child)).join('');
const inside = (node, name) => React.Children.toArray(node).flatMap((child) => (typeof child !== 'object' ? [] : [...(child.type?.displayName === name ? [child.props] : []), ...inside(child.props.children, name)]));
const buttons = () => [...shown('Button'), ...shown('IconButton'), ...shown('Tooltip').flatMap(({ children }) => inside(children, 'IconButton'))];

const signIn = async () => (await load('store/index.js')).store.dispatch({ type: 'user/fetchUser/fulfilled', payload: { id: 1, email: 'somebody@made-up.test', role: 'owner', isPlatformAdmin: true } });

test('a link with an address in the code leads to a page that exists', () => {
  // _document.js names pictures; no page shows the mega menu. "#contact" alone leads nowhere on other pages:
  // see src/utils/publicPagePart.js
  const files = globSync('src/**/*.js').filter((file) => !/^src\/(pages\/api|lib)\/|_document\.js|MegaMenuSection\.js/.test(file));
  const pages = globSync('src/pages/**/*.js').map((file) => new RegExp(`^${file.slice('src/pages'.length).replace(/(\/index)?\.js$/, '').replace(/\[[^\]]+\]/g, '[^/]+')}/?$`));
  const leads = (address) => !address.startsWith('#') && (!/^\/(?!\/|api\/)/.test(address) || pages.some((page) => page.test(address.split(/[?#]/)[0])));
  const lost = files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\b(?:href|to)="([^"]*)"/g)].filter(([, address]) => !leads(address)).map(([, address]) => `${file}: ${address}`));
  assert.deepEqual(lost, []);
});

test('the prices on the public page: to the sign-up, and to the page for larger organizations', async (t) => {
  const { default: PricingBlock } = await load('sections/landing/PricingBlock.js');
  const { IntlProvider } = require('react-intl');
  // Its parts move in when they are seen: here they are only asked for, not drawn
  let page;
  const Asked = () => { page = PricingBlock(); return null; };
  await drawScreen(t, React.createElement(IntlProvider, { locale: 'en', onError() {} }, React.createElement(Asked)));
  assert.deepEqual(inside(page, 'Button').map(({ href }) => href), ['/signup', '/signup', '/enterprise']);
});

test('"Privacy" and "Terms" at the foot of every page open their text', async (t) => {
  await drawInApp(t, 'layout/MainLayout/Footer.js');
  const links = () => shown('Link').filter(({ component }) => component === 'button');
  assert.deepEqual(links().map(({ children }) => children), ['Privacy', 'Terms']);
  for (const [says, title] of [['Privacy', 'Privacy Policy'], ['Terms', 'Terms of Service']]) {
    assert.equal(shown('DialogTitle').length, 0);
    await act(async () => links().find(({ children }) => children === says).onClick());
    assert.equal(wordsIn(shown('DialogTitle')[0].children), title);
    await press('Close');
  }
});

test('the system page shows no state that nobody has read, and nothing to press that does nothing', async (t) => {
  await signIn();
  await drawInApp(t, 'pages/internal/system.js');
  const everything = shown('ListItem').map(({ children }) => children);
  assert.ok(everything.length > 8, 'the page is there');
  assert.deepEqual(everything.flatMap((children) => [...inside(children, 'Switch'), ...inside(children, 'Chip')]), []);
  const off = everything.flatMap((children) => inside(children, 'Button'));
  assert.deepEqual(off.map(({ disabled, children }) => [disabled, children]), [[true, 'Clear (Not available yet)'], [true, 'Send (Not available yet)']]);
  assert.ok(buttons().every(({ onClick, disabled }) => onClick || disabled));
});

test('"Reset" gives back what is saved', async (t) => {
  const organization = { id: 1, title: 'Made up', description: 'Saved', logo_url: 'https://made-up.test/logo.png', info: { website: 'https://saved.test' }, sub_organizations: [{ id: 2, title: 'Training' }] };
  globalThis.fetch = async () => Response.json({ organization });
  await drawInApp(t, 'sections/apps/organization/OrganizationFormTab.js');
  await act(() => new Promise((done) => { setTimeout(done, 30); }));
  const website = () => shown('TextField').find(({ name }) => name === 'website');
  await act(async () => website().onChange({ target: { name: 'website', value: 'https://typed.test' }, persist() {} }));
  assert.equal(website().value, 'https://typed.test');
  await press('Reset');
  assert.equal(website().value, 'https://saved.test');
  assert.equal(shown('Button').find(({ children }) => children === 'Remove Logo (Not available yet)').disabled, true);
});

test('what isn\'t built yet is off and says so: the materials of a course, the Kirkpatrick export, the details of a subscription', async (t) => {
  const offs = () => buttons().filter(({ disabled }) => disabled).map(({ children, 'aria-label': label }) => label ?? wordsIn(children));
  globalThis.fetch = async () => Response.json({ subscriptions: [{ id: 'made-up', organizationId: 'made-up', organization: { id: 1, title: 'Made up' }, plan: { name: 'Essential' }, status: 'active' }], pagination: { total: 1 }, stats: {} });
  await drawInApp(t, 'sections/apps/courses/components/content/CourseSyllabus.js', {}, { course: { id: 1, title: 'Made up', modules: [] }, modules: [], objectives: [] });
  assert.ok(offs().includes('Download Materials (Not available yet)'), offs().join());
  await signIn();
  await drawInApp(t, 'pages/project-manager/reports/kirkpatrick.js');
  assert.ok(offs().join().includes('Export (Not available yet),Refresh'), offs().join());
  await drawInApp(t, 'pages/internal/subscriptions.js');
  await act(() => new Promise((done) => { setTimeout(done, 30); }));
  assert.ok(offs().includes('View Details'), offs().join());
});

test('the password page doesn\'t say that it changed one', async (t) => {
  await drawInApp(t, 'sections/apps/profiles/account/TabPassword.js');
  assert.deepEqual([buttons().length, shown('OutlinedInput').length, wordsIn(shown('Typography')[0].children)], [0, 0, "Your password belongs to the sign-in service, so it can't be changed here."]);
});

test('a section of the checklist folds at the first press, and opens at the next', async (t) => {
  await drawInApp(t, 'sections/widget/data/ToDoList.js', {}, { groupedItems: { Before: [{ id: 1, title: 'Book the room' }], After: [{ id: 2, title: 'Send the survey' }] } });
  const open = () => shown('Collapse').map((part) => part.in);
  const head = () => shown('Box').filter(({ onClick, children }) => onClick && inside(children, 'Avatar').length > 0)[0];
  assert.deepEqual(open(), [true, true]);
  await act(async () => head().onClick());
  assert.deepEqual(open(), [false, true]);
  await act(async () => head().onClick());
  assert.deepEqual(open(), [true, true]);
});

test('"Today" in the agenda says so when nothing is on today: in that day, or above the first one when today is none of them', async (t) => {
  const heard = {};
  t.mock.method(globalThis, 'addEventListener', (name, then) => { heard[name] = then; });
  t.mock.method(globalThis, 'dispatchEvent', (event) => heard[event.type]?.(event));
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  document.getElementById = () => null;
  const AGENDA = 'sections/apps/project-manager/Poject-page/Agenda-tab';
  const [{ store }, { projectApi }, { agendaClock }, { groupEventsByDay }, { useAgendaState }] = await Promise.all(['store/index.js', 'store/api/projectApi.js', 'utils/agendaClock.js', `${AGENDA}/utils/eventsByDay.js`, `${AGENDA}/hooks/useAgendaState.js`].map(load));
  await store.dispatch(projectApi.util.upsertQueryData('getProjectSettings', 7, { settings: { timezone: 'UTC' } }));
  const clock = agendaClock('UTC');
  const project = { id: 7, title: 'Made up', project_settings: {} };
  const on = (days) => { const start = new Date(Date.now() + days * 86400000); return { id: days + 10, title: `in ${days} days`, start: start.toISOString(), end: start.toISOString(), event_groups: [], event_attendees: [] }; };
  const says = () => shown('Typography').filter(({ children }) => children === 'No events today').length;

  for (const [name, days, before, after] of [['a day with events', [0, 1], 0, 0], ['a day between two others', [-1, 1], 1, 1], ['before the first day', [2, 3], 0, 1], ['after the last day', [-3, -2], 0, 1]]) {
    await t.test(name, async (one) => {
      const events = days.map(on);
      let goToToday;
      const Header = () => { ({ goToToday } = useAgendaState()); return null; };
      await drawInApp(one, `${AGENDA}/views/timeline/AgendaTimeline.js`, { id: '7' }, { project, events, onEventSelect() {} });
      await drawScreen(one, React.createElement(Header));
      assert.equal(says(), before);
      await act(async () => goToToday(events, groupEventsByDay(project, events, clock), clock));
      assert.equal(says(), after);
    });
  }
});
