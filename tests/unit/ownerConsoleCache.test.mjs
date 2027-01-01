// Run with: node --test tests/unit/ownerConsoleCache.test.mjs
// The owner console in the shared cache (store/api/ownerConsoleApi.js), on the real store. After a change,
// what shows is what the server answers: the change names the organisation or the role it changed, and only
// that is asked again. A refusal shows the route's own words; a provider's usage answer is the card's, even a
// refusal, as before. Only stand-ins answer here: nothing reaches a provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

let refuse = null; // { name, status, body }: the next request of that name is refused
let sent = [];
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.replace('/api/', '');
  const method = request.method ?? 'GET';
  sent.push(`${method} ${name}${url.search}`);
  if (refuse?.name === name) { const { status, body } = refuse; refuse = null; return Response.json(body, { status }); }
  if (name === 'internal/usage/stripe') return Response.json({ configured: false, error: 'Made-up: not set up' }, { status: 503 });
  if (name.startsWith('internal/usage/')) return Response.json({ costs: { total: 1 } });
  if (name === 'internal/role-permissions') return Response.json(url.searchParams.get('roleId') ? { totalEnabled: 1, permissionsByCategory: {} } : { roles: [{ id: 7 }] });
  if (name === 'internal/organizations/org-1') return Response.json({ id: 'org-1', members: [] });
  if (name === 'internal/organizations/org-2') return Response.json({ id: 'org-2', members: [] });
  return Response.json({ success: true, message: 'Made-up answer' });
};
const rest = async () => { for (let i = 0; i < 15; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('the owner console', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const owner = await load('store/api/ownerConsoleApi.js');
  const { refusalOf } = await load('store/api/organizationApi.js');
  const { retries } = await load('store/api/likeTheAppsAxios.js');
  retries.waits = [5, 5];
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const api = owner.ownerConsoleApi.endpoints;
  const open = async (...questions) => {
    store.dispatch(projectApi.util.resetApiState());
    const held = questions.map((question) => store.dispatch(question));
    await rest();
    sent = [];
    return held;
  };

  await t.test('a change to one organisation asks that organisation again, and the list only when its status changed', async () => {
    const held = await open(
      api.getOwnerOrganization.initiate('org-1'), api.getOwnerOrganization.initiate('org-2'),
      api.getOwnerOrganizations.initiate({ page: '1', limit: '25' }), api.getOwnerSubscriptions.initiate({ page: '1' }),
      api.getDefaultRoles.initiate(), api.getPlanLimits.initiate()
    );
    const changes = {
      'member edited': api.updateMember.initiate({ id: 'org-1', memberId: 'm-1', firstName: 'Made-up' }),
      'member removed': api.removeMember.initiate({ id: 'org-1', memberId: 'm-1', keepsAccount: true }),
      'subscription reactivated': api.reactivateOrganizationSubscription.initiate('org-1'),
      'switched off': api.setOrganizationStatus.initiate({ id: 'org-1', isActive: false }),
      'plan changed': api.changeOrganizationPlan.initiate({ id: 'org-1', planId: 'professional' }),
      // The list page asks itself again after its own changes, counting again
      deleted: api.deleteOrganization.initiate({ id: 'org-1', confirmTitle: 'Made-up' })
    };
    // Switching off and deleting also ask the list again: it shows each one's status. The list page's own
    // question after its change joins that one instead of keeping an answer that was on its way.
    const alsoTheList = ['switched off', 'deleted'];
    for (const [change, question] of Object.entries(changes)) {
      sent = [];
      await store.dispatch(question).unwrap();
      await rest();
      const expected = ['GET internal/organizations/org-1', ...(alsoTheList.includes(change) ? ['GET internal/organizations?page=1&limit=25'] : [])];
      assert.deepEqual(sent.slice(1).toSorted(), expected.toSorted(), change);
    }
    assert.ok(sent[0].startsWith('DELETE internal/organizations/org-1'));
    held.forEach((question) => question.unsubscribe());
  });

  await t.test('each change is sent where its route is, with what the window said', async () => {
    await open();
    await store.dispatch(api.removeMember.initiate({ id: 'org-1', memberId: 'm-1', keepsAccount: true })).unwrap();
    await store.dispatch(api.removeMember.initiate({ id: 'org-1', memberId: 'm-2', keepsAccount: false })).unwrap();
    assert.deepEqual(sent, ['DELETE internal/organizations/org-1/users/m-1?keepsAccount=true', 'DELETE internal/organizations/org-1/users/m-2']);
    sent = [];
    const list = store.dispatch(api.getOwnerOrganizations.initiate({ page: '2', limit: '25', sortBy: 'title', search: undefined, countRoles: undefined }));
    await rest();
    assert.deepEqual(sent, ['GET internal/organizations?page=2&limit=25&sortBy=title'], 'nothing empty in the question');
    list.unsubscribe();
  });

  await t.test("a role's permissions: the role and the role list are asked again after a change", async () => {
    const held = await open(api.getDefaultRoles.initiate(), api.getDefaultRolePermissions.initiate(7), api.getDefaultRolePermissions.initiate(8));
    await store.dispatch(api.saveDefaultRolePermissions.initiate({ roleId: 7, permissionId: 1, isEnabled: true })).unwrap();
    await rest();
    assert.deepEqual(sent.slice(1).sort(), ['GET internal/role-permissions', 'GET internal/role-permissions?roleId=7']);
    held.forEach((question) => question.unsubscribe());
  });

  await t.test("a provider's answer is its card's, even a refusal, and is not asked again", async () => {
    const held = await open();
    const stripe = store.dispatch(api.getServiceUsage.initiate('stripe'));
    const neon = store.dispatch(api.getServiceUsage.initiate('neon'));
    await rest();
    assert.deepEqual(await stripe.unwrap(), { configured: false, error: 'Made-up: not set up' });
    assert.deepEqual(await neon.unwrap(), { costs: { total: 1 } });
    assert.deepEqual(sent.sort(), ['GET internal/usage/neon', 'GET internal/usage/stripe'], 'one question each');
    const unknown = await store.dispatch(api.getServiceUsage.initiate('made-up'));
    assert.ok(unknown.error, 'no route, no question');
    [stripe, neon, ...held].forEach((question) => question.unsubscribe());
  });

  await t.test('a refusal shows its own words, a server error the general sentence', async () => {
    await open();
    const refused = async (name, status, body, question, general) => {
      refuse = { name, status, body };
      return refusalOf((await store.dispatch(question)).error, general);
    };
    assert.equal(await refused('internal/organizations/org-1/status', 409, { error: 'Made-up refusal: a platform admin stays' },
      api.setOrganizationStatus.initiate({ id: 'org-1', isActive: false }), 'Failed'), 'Made-up refusal: a platform admin stays');
    assert.equal(await refused('internal/subscription-limits', 400, { error: 'Invalid', message: 'Made-up: a limit must be a number' },
      api.savePlanLimits.initiate({ planId: 'essential' }), 'Failed to save'), 'Made-up: a limit must be a number');
    assert.equal(await refused('internal/role-permissions', 500, { error: 'Internal error', code: 'INTERNAL_ERROR' },
      api.saveDefaultRolePermissions.initiate({ roleId: 7 }), 'Failed to update permission'), 'Failed to update permission');
  });

  await t.test('the people of an organisation are counted again each time a window opens', async () => {
    await open();
    const first = store.dispatch(api.getPeopleCount.initiate('org-1', { forceRefetch: true }));
    await rest();
    first.unsubscribe();
    await rest();
    assert.equal(store.getState().projectApi.queries['getPeopleCount("org-1")'], undefined, 'nothing is kept once the window closes');
  });
});
