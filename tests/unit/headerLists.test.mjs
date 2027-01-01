// Run with: node --test tests/unit/headerLists.test.mjs
// The header's lists of places to switch to (store/api/switchApi.js): the sub-organisations in the header, and
// the organisations in the profile menu and on the subscription-inactive page. A list shows only the newest
// answer: nothing of an earlier answer while a new one is on its way, nothing after a refresh that failed, and
// nothing is kept of a list nobody shows. The real store and hooks run here; only the server is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

// ---- the stand-in server
const server = {
  'organization/list-organizations': { success: true, subOrganizations: [{ id: 11, title: 'Made-up branch' }, { id: 12, title: 'Other made-up branch' }], currentSubOrganizationId: 11 },
  'organization/list-parent-organizations': { success: true, organizations: [{ id: 'org-1', title: 'Made-up organisation', isCurrent: true }, { id: 'org-2', title: 'Other made-up organisation' }] }
};
let refuse = null; // the name of the next request that fails
let held = null; // while set, answers wait for it
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url ?? request, 'http://made-up.test').pathname.replace('/api/', '');
  if (held) await held.promise;
  if (refuse === name) { refuse = null; return Response.json({ error: 'Made-up failure' }, { status: 400 }); }
  return Response.json(server[name] ?? {});
};

const node = (props) => ({ childNodes: [], style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, ...props });
const document = node({ nodeType: 9, nodeName: '#document', activeElement: null });
const hold = () => { let release; const promise = new Promise((done) => { release = done; }); held = { promise, release }; };
const letGo = () => { held?.release(); held = null; };

test('the header lists show only the newest answer', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { useSwitchableSubOrganizations, useParentOrganizations } = await load('store/api/switchApi.js');
  t.after(() => { store.dispatch(projectApi.util.resetApiState()); });

  globalThis.window = globalThis;
  globalThis.document = document;
  globalThis.HTMLIFrameElement = class {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { Provider } = require('react-redux');
  const { act } = React;
  const rest = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((done) => { setTimeout(done, 1); }); });
  const saved = (name) => Object.keys(store.getState().projectApi.queries).filter((key) => key.startsWith(name));

  // Shows a hook as a screen would, with the props given; `shown` is what it returned last
  const show = async (useList, props) => {
    const seen = { shown: null };
    const List = (p) => { seen.shown = useList(p); return null; };
    const root = createRoot(node({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document }));
    seen.change = async (next) => { await act(async () => { root.render(React.createElement(Provider, { store }, React.createElement(List, next))); }); };
    seen.close = async () => { await act(async () => { root.unmount(); }); await rest(); };
    await seen.change(props);
    await rest();
    return seen;
  };
  const titles = (list) => list.map(({ title }) => title);

  await t.test('sub-organisations: a refresh that failed lists nothing, and says so', async () => {
    const header = await show(useSwitchableSubOrganizations, { skip: false });
    assert.deepEqual(titles(header.shown.subOrganizations), ['Made-up branch', 'Other made-up branch']);
    assert.equal(header.shown.currentSubOrgId, 11);
    assert.equal(header.shown.listError, null);

    refuse = 'organization/list-organizations';
    await act(async () => { header.shown.refetch(); });
    await rest();
    assert.deepEqual(header.shown.subOrganizations, [], 'after a failed refresh, nothing of the answer before');
    assert.equal(header.shown.currentSubOrgId, null);
    assert.equal(header.shown.listError, 'Failed to load sub-organizations');

    await act(async () => { header.shown.refetch(); });
    await rest();
    assert.equal(header.shown.subOrganizations.length, 2, 'the next answer lists again');
    assert.equal(header.shown.listError, null);

    // The caches are emptied with the header on screen (another person or place): nothing of the list before
    // while the new one is on its way
    server['organization/list-organizations'] = { success: true, subOrganizations: [{ id: 21, title: 'Made-up branch elsewhere' }], currentSubOrganizationId: 21 };
    hold();
    await act(async () => { store.dispatch(projectApi.util.resetApiState()); });
    await rest();
    assert.equal(header.shown.loading, true);
    assert.deepEqual(header.shown.subOrganizations, [], 'while asking again: nothing of the list before');
    assert.equal(header.shown.currentSubOrgId, null);
    letGo();
    await rest();
    assert.deepEqual(titles(header.shown.subOrganizations), ['Made-up branch elsewhere']);

    await header.close();
    assert.deepEqual(saved('getSwitchableSubOrganizations'), [], 'a list nobody shows is not kept');
  });

  await t.test('organisations in the profile menu: each opening shows only its own answer', async () => {
    const menu = await show(useParentOrganizations, { open: false });
    assert.deepEqual(menu.shown.organizations, [], 'closed: nothing is asked or listed');
    assert.deepEqual(saved('getParentOrganizations'), []);

    await menu.change({ open: true });
    await rest();
    assert.deepEqual(titles(menu.shown.organizations), ['Made-up organisation', 'Other made-up organisation']);

    await menu.change({ open: false });
    await rest();
    assert.deepEqual(menu.shown.organizations, []);
    assert.deepEqual(saved('getParentOrganizations'), [], 'closed: the list is not kept');

    // Opened again: nothing of the first answer while the new one is on its way
    server['organization/list-parent-organizations'] = { success: true, organizations: [{ id: 'org-2', title: 'Other made-up organisation', isCurrent: true }] };
    hold();
    await menu.change({ open: true });
    await rest();
    assert.equal(menu.shown.loading, true);
    assert.deepEqual(menu.shown.organizations, [], 'while asking: nothing of the opening before');
    letGo();
    await rest();
    assert.deepEqual(titles(menu.shown.organizations), ['Other made-up organisation']);

    // Opened again, and the answer fails: an empty list, as before
    await menu.change({ open: false });
    await rest();
    refuse = 'organization/list-parent-organizations';
    await menu.change({ open: true });
    await rest();
    assert.deepEqual(menu.shown.organizations, [], 'a failed answer lists nothing');
    await menu.close();
    assert.deepEqual(saved('getParentOrganizations'), []);
  });
});

test('every list of places to switch to reads it the same way', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (file) => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8');
  for (const file of ['layout/MainLayout/Header/HeaderContent/OrganizationSwitcher.js', 'layout/MainLayout/Header/HeaderContent/Profile/index.js', 'pages/subscription-inactive.js']) {
    const code = read(file);
    assert.ok(!/useGet(SwitchableSubOrganizations|ParentOrganizations)Query/.test(code), `${file} reads a list through the hooks of switchApi.js`);
  }
});
