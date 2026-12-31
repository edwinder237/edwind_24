// Run with: node --test tests/unit/projectPageKeepsToItself.test.mjs
// The project page keeps to its own project. The real page and the real store run here; only the
// network, the address and what is drawn inside the page are stand-ins. "Drawn" notes, each time the
// inside of the page is drawn, which project every store holds at that moment: it must always be
// the project of the address, also when the answers were saved earlier or arrive too late.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

// ---- the network: made-up projects 2 and 7. `hold(7)` keeps the answers about 7 waiting until released
const asked = [];
const held = new Map();
const failing = new Map(); // the name of a request → the status it is answered with
const answers = (id) => ({
  fetchProjectSettings: { success: true, data: { project: { id, title: `Project ${id}` }, settings: {}, projectInstructors: [{ id: id * 10 }], projectCurriculums: [{ curriculumId: id * 100 }] } },
  fetchProjectAgenda: { success: true, data: { projectInfo: { id }, groups: [{ id: id * 10, groupName: `Group of ${id}` }], events: [{ id: id * 10, title: `Event of ${id}` }], instructors: [{ id: id * 10 }] } },
  fetchParticipantsDetails: [{ id: id * 10, projectId: id, participant: { id: `person-${id}` } }],
  // What the saving routes answer: the new row
  'add-group': { group: { id: id * 10 + 1 } },
  'db-create-event': { event: { id: id * 10 + 1 } },
  'db-create-project_participant': { success: true, projectParticipant: { id: id * 10 + 1, participant: {} } }
});
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url).pathname.split('/').pop();
  const { projectId } = request.method === 'POST' ? await request.json() : { projectId: Number(new URL(request.url).searchParams.get('projectId')) };
  asked.push(`${name} ${projectId}`);
  if (held.has(projectId)) await held.get(projectId).promise;
  if (failing.has(name)) return Response.json({ error: 'made up' }, { status: failing.get(name) });
  return Response.json(answers(projectId)[name] ?? { success: true, data: { projectId } });
};
const hold = (id) => { held.set(id, Promise.withResolvers()); };
const release = (id) => { held.get(id).resolve(); held.delete(id); };

// ---- the smallest document React can work in: the page's inside is a stand-in that draws nothing
const node = (props) => ({ childNodes: [], style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild(child) { this.childNodes.push(child); return child; }, insertBefore(child) { this.childNodes.push(child); return child; }, removeChild(child) { this.childNodes.splice(this.childNodes.indexOf(child), 1); return child; }, ...props });
const document = node({ nodeType: 9, nodeName: '#document', activeElement: null });
const element = (tag) => node({ nodeType: 1, nodeName: tag.toUpperCase(), tagName: tag.toUpperCase(), namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document });
Object.assign(document, { createElement: element, createElementNS: (_, tag) => element(tag), createTextNode: (text) => node({ nodeType: 3, nodeValue: text, ownerDocument: document }), documentElement: element('html'), defaultView: globalThis });
globalThis.HTMLIFrameElement = class {};

const address = { query: {} };
const drawn = [];
const stand = (file, value) => { require.cache[file] = { id: file, filename: file, loaded: true, exports: value }; };

test('the project page keeps to its own project', async (t) => {
  const src = new URL('../../src/', import.meta.url).pathname;
  const React = require('react');
  const { act } = React;
  const nothing = { __esModule: true, default: () => null };
  stand(require.resolve('next/router'), { useRouter: () => address });
  stand(`${src}layout/index.js`, nothing);
  stand(`${src}components/Loader.js`, nothing);
  stand(`${src}utils/axios.js`, { __esModule: true, default: { post: async (url, body) => ({ data: await (await fetch(new Request(url, { method: 'POST', body: JSON.stringify(body) }))).json() }) } });
  stand(`${src}hooks/useUser.js`, { __esModule: true, default: () => ({ user: { role: 'admin' } }) });
  stand(`${src}sections/apps/project-manager/Poject-page/ProjectPage.js`, { __esModule: true, default: ({ projectId }) => {
    const state = store.getState(); // the store is loaded below, before anything is drawn
    const ids = (slice) => state[slice].ids.map((id) => id / 10);
    React.useEffect(() => { drawn.push('opened'); return () => { drawn.push('closed'); }; }, []);
    drawn.push({ address: Number(address.query.id), page: projectId, title: state.projectSettings.projectInfo?.title, settings: state.projectSettings.projectId, agenda: state.projectAgenda.projectInfo?.id, instructors: state.projectAgenda.instructors.map((one) => one.id / 10), current: state.settings.currentProjectId, people: ids('participants'), groups: ids('groups'), events: ids('events') });
    return null;
  } });
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { default: ProjectDefault } = await load('pages/projects/[id].js');
  // Only now: with a window, the store would look for a browser's storage
  globalThis.window = globalThis;
  globalThis.document = document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = require('react-dom/client');
  const { Provider } = require('react-redux');

  let root = null;
  const wait = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((done) => { setTimeout(done, 1); }); });
  const draw = () => act(async () => { root.render(React.createElement(Provider, { store }, React.createElement(ProjectDefault))); });
  // From the list of projects: the page is new. From one project straight to another (back, forward, search): the same page gets another address
  const open = async (id) => { address.query = { id: String(id) }; root ??= createRoot(element('div')); await draw(); await wait(); };
  const leave = async () => { await act(async () => { root.unmount(); }); root = null; address.query = {}; };
  const only = (id) => ({ address: id, page: id, title: `Project ${id}`, settings: id, agenda: id, instructors: [id], current: id, people: [id], groups: [id], events: [id] });
  const check = (id) => {
    const states = drawn.filter((one) => typeof one === 'object');
    assert.ok(states.some((one) => one.address === id), `project ${id} was never drawn`);
    for (const one of states) assert.deepEqual(one, only(one.address));
    return drawn.splice(0);
  };

  await t.test('opened from the list, also when its answers were saved earlier', async () => {
    for (const id of [2, 7, 2, 7]) { await open(id); check(id); await leave(); drawn.length = 0; }
  });

  await t.test('from one project straight to another, everything that was open is closed', async () => {
    await open(2); check(2);
    for (const id of [7, 2, 7]) {
      await open(id);
      assert.deepEqual(check(id).filter((one) => typeof one === 'string'), ['closed', 'opened']);
    }
    await leave(); drawn.length = 0;
  });

  await t.test('answers about the project before arrive when this one is open', async () => {
    for (const between of [leave, async () => {}]) {
      await act(async () => { store.dispatch(projectApi.util.resetApiState()); });
      await open(2); await between();
      hold(7); await open(7); await between(); await open(2);
      release(7); await wait();
      check(2);
      // Nothing is drawn again for an answer that is not used, so the stores are looked at themselves
      const state = store.getState();
      assert.deepEqual([state.projectSettings.projectId, state.projectAgenda.projectInfo.id, state.participants.ids, state.groups.ids, state.events.ids], [2, 2, [20], [20], [20]]);
      await leave(); drawn.length = 0;
    }
  });

  await t.test('actions started on the project before are answered when this one is open', async () => {
    const settings = await load('store/reducers/project/settings.js');
    const { refreshSessions } = await load('store/api/projectApi.js');
    const { addGroup, createEvent, addParticipant } = projectApi.endpoints;
    // Everything the stores hold at any moment of `work`, by the project it belongs to (row 71 is a new one of project 7)
    const heldDuring = async (work) => {
      const seen = new Set();
      const stop = store.subscribe(() => {
        const state = store.getState();
        seen.add(`settings ${state.projectSettings.projectId}`).add(`agenda ${state.projectAgenda.projectInfo?.id}`);
        for (const slice of ['participants', 'groups', 'events']) for (const id of state[slice].ids) seen.add(`${slice} ${id}`);
      });
      await work(); stop();
      return [...seen].sort();
    };
    const start = (id) => act(async () => {
      for (const action of [refreshSessions(id), settings.fetchProjectSettings(id, true), addGroup.initiate({ projectId: id, groupData: {} }), createEvent.initiate({ projectId: id, eventData: {} }), addParticipant.initiate({ projectId: id, participantData: {} })]) store.dispatch(action);
    });
    await open(7); hold(7); await start(7);
    await open(2);
    const own = ['agenda 2', 'events 20', 'groups 20', 'participants 20', 'settings 2'];
    assert.deepEqual(await heldDuring(async () => { release(7); await wait(); }), own);
    check(2);
    // The same actions on the project that is open do reach its lists
    assert.deepEqual(await heldDuring(async () => { await start(2); await wait(); }), [...own, 'events 21', 'groups 21', 'participants 21'].sort());
    await leave(); drawn.length = 0;
  });

  await t.test('saved answers are shown at once, and then checked', async () => {
    asked.length = 0;
    await open(2); check(2); await leave(); drawn.length = 0;
    assert.deepEqual(asked.sort(), ['fetchParticipantsDetails 2', 'fetchProjectAgenda 2', 'fetchProjectSettings 2']);
  });

  await t.test('what the Assessments tab saved on an earlier visit is not used again', async () => {
    const assessments = projectApi.endpoints.getProjectAssessments;
    const isSaved = (id) => assessments.select(id)(store.getState()).isSuccess;
    for (const id of [2, 7]) await act(async () => { const tab = store.dispatch(assessments.initiate(id)); await tab; tab.unsubscribe(); });
    assert.deepEqual([isSaved(2), isSaved(7)], [true, true]);
    await open(2); await leave(); drawn.length = 0;
    assert.deepEqual([isSaved(2), isSaved(7)], [false, true]);
  });

  await t.test('a check that fails leaves the page with its saved answer, unless the server refuses it', async () => {
    const closes = async (name, tag, status) => {
      await open(2); check(2);
      failing.set(name, status);
      await act(async () => { store.dispatch(projectApi.util.invalidateTags([{ type: tag, id: 2 }])); }); await wait();
      failing.clear();
      const closed = drawn.includes('closed');
      await leave(); drawn.length = 0;
      await act(async () => { store.dispatch(projectApi.util.resetApiState()); });
      return closed;
    };
    for (const [name, tag] of [['fetchProjectSettings', 'Project'], ['fetchProjectAgenda', 'ProjectAgenda'], ['fetchParticipantsDetails', 'ProjectParticipants']]) {
      asked.length = 0;
      assert.equal(await closes(name, tag, 500), false, name);
      assert.equal(asked.filter((one) => one === `${name} 2`).length, 2, `${name} was not asked again`);
      assert.equal(await closes(name, tag, 403), true, `${name}, refused`);
      // With no saved answer there is nothing to show
      failing.set(name, 500); await open(2); failing.clear();
      assert.deepEqual(drawn, [], `${name}, the first time`);
      await leave(); await act(async () => { store.dispatch(projectApi.util.resetApiState()); });
    }
  });

  // Saved answers are kept for ten minutes; without this the test would wait for that
  store.dispatch(projectApi.util.resetApiState());
});

// As text ("7") and as a number (7) the same project is asked for twice, and is saved twice
test('everything on the project page takes the project\'s number from useProjectId', () => {
  const root = new URL('../../src/', import.meta.url);
  const files = readdirSync(new URL('sections/apps/project-manager/Poject-page/', root), { recursive: true }).filter((file) => file.endsWith('.js')).map((file) => `sections/apps/project-manager/Poject-page/${file}`);
  assert.ok(files.length > 100);
  for (const file of [...files, 'components/ToolAccessManager.js']) {
    const code = readFileSync(new URL(file, root), 'utf8');
    assert.equal(/(projectSettings|projectAgenda)\?*\.projectId\b|\bcurrentProjectId\b|\bprojectInfo\?*\.id\b|\bquery\?*\.id\b/.exec(code)?.[0], undefined, file);
  }
});
