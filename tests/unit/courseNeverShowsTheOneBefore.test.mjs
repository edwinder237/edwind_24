// Run with: node --test tests/unit/courseNeverShowsTheOneBefore.test.mjs
// When the course page shows another course without closing (the search, for example), or another module
// is chosen, what it draws is the new one's, or nothing: never the one before it, also while the new answer
// is slow and when it fails. The real hooks and the real store run here; only the network and the document
// are stand-ins. Each list is drawn with the course or module it was drawn for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

// ---- the network: everything about course or module N says N. `hold(N)` keeps N's answers waiting, `fail(N)` refuses them
const held = new Map();
const failing = new Set();
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.split('/').pop();
  const of = Number(url.searchParams.get('courseId') ?? url.searchParams.get('moduleId'));
  if (held.has(of)) await held.get(of).promise;
  if (failing.has(of)) return Response.json({ error: 'Made-up refusal' }, { status: 400 });
  const answer = {
    getModulesWithActivities: { modules: [{ id: of * 10 + 1, of }] },
    'checklist-items': [{ id: of * 10 + 2, of }],
    'course-objectives': { success: true, objectives: [{ id: of * 10 + 3, of }] },
    'module-objectives': { success: true, objectives: [{ id: of * 10 + 4, of }] }
  }[name] ?? [];
  return Response.json(answer);
};
const hold = (id) => { held.set(id, Promise.withResolvers()); };
const release = (id) => { held.get(id).resolve(); held.delete(id); };

// ---- the smallest document React can work in
const node = (props) => ({ childNodes: [], style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild(child) { this.childNodes.push(child); return child; }, insertBefore(child) { this.childNodes.push(child); return child; }, removeChild(child) { this.childNodes.splice(this.childNodes.indexOf(child), 1); return child; }, ...props });
const document = node({ nodeType: 9, nodeName: '#document', activeElement: null });
const element = (tag) => node({ nodeType: 1, nodeName: tag.toUpperCase(), tagName: tag.toUpperCase(), namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document });
Object.assign(document, { createElement: element, createElementNS: (_, tag) => element(tag), createTextNode: (text) => node({ nodeType: 3, nodeValue: text, ownerDocument: document }), documentElement: element('html'), defaultView: globalThis });
globalThis.HTMLIFrameElement = class {};

test('a course or a module never shows the one before it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const React = require('react');
  const { act } = React;
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const content = await load('store/api/courseContentApi.js');
  const objectives = await load('store/api/courseObjectivesApi.js');
  globalThis.window = globalThis;
  globalThis.document = document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = require('react-dom/client');
  const { Provider } = require('react-redux');
  t.after(() => { store.dispatch(projectApi.util.resetApiState()); });

  const drawn = [];
  const Page = ({ courseId, moduleId }) => {
    const opened = content.useCourseModulesOnOpen(courseId);
    const checklist = content.useCourseChecklist(courseId);
    React.useEffect(() => { checklist.openChecklist(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    drawn.push({
      courseId, moduleId, loading: opened.loading,
      lists: {
        modules: opened.modules, 'modules in a part': content.useCourseModules(courseId), checklist: checklist.checklistItems,
        'course objectives': objectives.useCourseObjectives(courseId), 'module objectives': objectives.useModuleObjectives(moduleId)
      }
    });
    return null;
  };
  const root = createRoot(element('div'));
  const wait = () => act(async () => { for (let i = 0; i < 20; i += 1) await new Promise((done) => { setTimeout(done, 1); }); });
  const show = async (courseId, moduleId) => { await act(async () => { root.render(React.createElement(Provider, { store }, React.createElement(Page, { courseId, moduleId }))); }); await wait(); };
  /** Every list drawn is the one of the course or module it was drawn for, or empty */
  const neverTheOneBefore = () => {
    for (const { courseId, moduleId, lists } of drawn) {
      for (const [name, list] of Object.entries(lists)) {
        const of = name === 'module objectives' ? moduleId : courseId;
        assert.ok(list.every((one) => one.of === of), `${name} drawn for ${of}: ${JSON.stringify(list)}`);
      }
    }
  };
  const last = () => drawn.at(-1);

  await show(1, 11);
  assert.deepEqual(Object.values(last().lists).map((list) => list.length), [1, 1, 1, 1, 1], 'course 1 and module 11 shown');

  // Another course whose answers are slow: nothing of course 1 while they wait, and the page waits again
  hold(2);
  await show(2, 11);
  assert.equal(last().loading, true, 'waits for course 2');
  assert.deepEqual([last().lists.modules, last().lists.checklist, last().lists['course objectives']], [[], [], []]);
  await act(async () => { release(2); }); await wait();
  assert.equal(last().loading, false);
  assert.deepEqual([last().lists.modules[0].of, last().lists.checklist[0].of, last().lists['course objectives'][0].of], [2, 2, 2]);

  // Another course whose answers fail: nothing of course 2
  failing.add(3);
  await show(3, 11);
  assert.equal(last().loading, false, 'a failed answer ends the wait');
  assert.deepEqual([last().lists.modules, last().lists.checklist, last().lists['course objectives']], [[], [], []]);
  failing.delete(3);

  // Another module, slow, then one that fails: never module 11's objectives
  await show(1, 11);
  hold(12);
  await show(1, 12);
  assert.deepEqual(last().lists['module objectives'], []);
  await act(async () => { release(12); }); await wait();
  assert.equal(last().lists['module objectives'][0].of, 12);
  failing.add(13);
  await show(1, 13);
  assert.deepEqual(last().lists['module objectives'], []);

  neverTheOneBefore();
  await act(async () => { root.unmount(); });
});
