// Run with: node --test tests/unit/changesNameWhatTheyShow.test.mjs
// A saved change asks again only the questions it names (Redux Toolkit 2). These changes write something that
// another question on the same page shows, so they name it too:
// - a module renamed or deleted: the course checklist (each item says its module; a deletion takes its items)
// - an organisation switched off or deleted in the owner console: the list of organisations (its status column)
// - a plan changed or synced from Stripe: the sub-organisations tab (how many the plan allows)
// On the real store; only the server is a stand-in, and no call reaches Stripe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let asked = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  asked.push(`${request.method ?? 'GET'} ${url.pathname.replace('/api/', '')}`);
  return Response.json({ success: true, organizations: [], subOrganizations: [], items: [] });
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('changes name the questions that show what they changed', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { courseContentApi } = await load('store/api/courseContentApi.js');
  const { ownerConsoleApi } = await load('store/api/ownerConsoleApi.js');
  const { organizationApi } = await load('store/api/organizationApi.js');
  const { adminApi } = await load('store/api/adminApi.js');
  const { fetchUser } = await load('store/reducers/user.js');
  globalThis.window = globalThis;
  t.after(() => { store.dispatch(projectApi.util.resetApiState()); });

  // Shows the question, makes the change, and says how often the question was asked
  const askedAgain = async (question, questionPath, change) => {
    store.dispatch(projectApi.util.resetApiState());
    store.dispatch(fetchUser.fulfilled({ id: 'person-1', organizationId: 'org-1' }, 'signed in'));
    const screen = store.dispatch(question);
    await rest();
    asked = [];
    await store.dispatch(change);
    await rest();
    screen.unsubscribe();
    return asked.filter((line) => line.startsWith('GET ') && line.slice(4).split('?')[0] === questionPath).length;
  };

  const checklist = () => courseContentApi.endpoints.getCourseChecklist.initiate(5);
  for (const name of ['updateModule', 'deleteModule']) {
    assert.equal(await askedAgain(checklist(), 'courses/checklist-items', courseContentApi.endpoints[name].initiate({ body: { id: 1 }, courseId: 5 })), 1, `${name}: the checklist is asked again`);
  }
  assert.equal(await askedAgain(checklist(), 'courses/checklist-items', courseContentApi.endpoints.createActivity.initiate({ body: {}, courseId: 5 })), 0, 'an activity change leaves the checklist alone');

  const owners = () => ownerConsoleApi.endpoints.getOwnerOrganizations.initiate({});
  assert.equal(await askedAgain(owners(), 'internal/organizations', ownerConsoleApi.endpoints.setOrganizationStatus.initiate({ id: 'org-2', status: 'inactive' })), 1, 'switched off: the list is asked again');
  assert.equal(await askedAgain(owners(), 'internal/organizations', ownerConsoleApi.endpoints.deleteOrganization.initiate({ id: 'org-2', confirmTitle: 'Made-up' })), 1, 'deleted: the list is asked again');

  const subs = () => adminApi.endpoints.getSubOrganizations.initiate();
  for (const name of ['changePlan', 'syncSubscription']) {
    assert.equal(await askedAgain(subs(), 'organization/sub-organizations', organizationApi.endpoints[name].initiate({ planId: 'made-up' })), 1, `${name}: the sub-organisations are asked again`);
  }
});
