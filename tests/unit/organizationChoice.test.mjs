// Run with: node --test tests/unit/organizationChoice.test.mjs
// A person can choose, and work in, only an organization they are a member of. The real routes behind
// the real sign-in check; only the sign-in provider is a stand-in, which knows one membership.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

// None is real, and nothing leaves this machine
for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const MEMBER = 'own-workos-user';
const USER = { object: 'user', id: MEMBER, email: 'own-user@example.test' };
const MEMBERSHIP = { object: 'organization_membership', id: 'own-workos-member-user', user_id: MEMBER, organization_id: 'own-workos-org', status: 'active', role: { slug: 'admin' } };
globalThis.fetch = async (request) => {
  const url = String(request?.url ?? request);
  if (url.includes('/organization_memberships')) return Response.json({ object: 'list', data: [MEMBERSHIP], list_metadata: {} });
  if (url.endsWith(`/users/${MEMBER}`)) return Response.json(USER);
  throw new Error(`no test reaches the network: ${url}`);
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running

let store;
useAsSharedClient(() => store);
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { encrypt } = await import('../../src/lib/crypto/index.js');

const chosen = (organizationId) => encodeURIComponent(encrypt({ organizationId }));
async function call(path, body = {}, current = null, method = 'POST') {
  store = createSchemaDb(twoOrganizations());
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const cookies = [`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: MEMBER, sessionId: 'made-up' })}`, ...(current ? [`edwind_current_org=${chosen(current)}`] : []), 'csrf-token=made-up'];
  const res = makeRes();
  const { log, error, warn } = console;
  Object.assign(console, { log() {}, error() {}, warn() {} });
  await route({ method, url: `/api/${path}`, query: {}, body, headers: { cookie: cookies.join('; '), 'x-csrf-token': 'made-up' } }, res).finally(() => Object.assign(console, { log, error, warn }));
  const user = store.tables.user.find((row) => row.workos_user_id === MEMBER);
  return { status: res.statusCode, text: JSON.stringify(res.body), subOrganization: user.sub_organizationId, cookie: String(res.getHeader?.('Set-Cookie') ?? '') };
}

test('the own organization and its parts can be chosen', async () => {
  const part = await call('organization/switch-organization', { subOrganizationId: 1002 }, 'own-org');
  assert.deepEqual([part.status, part.subOrganization], [200, 1002], part.text);
  const whole = await call('organization/switch-parent-organization', { organizationId: 'own-org' }, 'own-org');
  assert.equal(whole.status, 200, whole.text);
  assert.match(whole.cookie, /edwind_current_org=/);
  const first = await call('organization/initialize-session');
  assert.equal(first.status, 200, first.text);
  assert.match(first.text, /own-org/);
});

const FOREIGN_SUB = 1001 + SHIFT;
for (const [path, body] of [
  ['organization/switch-organization', { subOrganizationId: FOREIGN_SUB }],
  ['organization/switch-organization', { subOrganizationId: String(FOREIGN_SUB) }],
  ['organization/switch-organization', { organizationId: FOREIGN_SUB }],
  ['organization/switch-parent-organization', { organizationId: 'foreign-org' }],
]) {
  test(`${path} refuses ${JSON.stringify(body)}`, async () => {
    const answer = await call(path, body, 'own-org');
    assert.equal(answer.status, 403, answer.text);
    assert.doesNotMatch(answer.text, /foreign/i);
    assert.equal(answer.subOrganization, 1001, 'the choice stays as it was');
    assert.doesNotMatch(answer.cookie, /edwind_current_org=/);
  });
}

test('the shared function behind the choice refuses it too', async () => {
  const { setCurrentOrganization } = await import('../../src/lib/session/organizationSession.js');
  const { attachVerifiedIdentity } = await import('../../src/lib/auth/sessionIdentity.js');
  const { WorkOS } = await import('@workos-inc/node');
  store = createSchemaDb(twoOrganizations());
  const req = { headers: { cookie: `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: MEMBER })}` } };
  attachVerifiedIdentity(req);
  const res = makeRes();
  const { error } = console;
  console.error = () => {};
  await assert.rejects(setCurrentOrganization(req, res, 'foreign-org', new WorkOS()), /does not have access/).finally(() => { console.error = error; });
  assert.equal(res.getHeader('Set-Cookie'), undefined);
});

test('a browser that still names an organization the person has left gets nothing from it', async () => {
  const answer = await call('projects/fetchParticipantsDetails', { projectId: 1301 + SHIFT }, 'foreign-org');
  assert.equal(answer.status, 403, answer.text);
  assert.doesNotMatch(answer.text, /foreign/i);
  const own = await call('projects/fetchParticipantsDetails', { projectId: 1301 }, 'own-org');
  assert.equal(own.status, 200, own.text);
});

test('who is signed in, in a browser where somebody else chose theirs, is told about their own organization only', async () => {
  const answer = await call('user', {}, 'foreign-org', 'GET');
  assert.equal(answer.status, 200, answer.text);
  assert.doesNotMatch(answer.text, /foreign/i);
  const own = await call('user', {}, 'own-org', 'GET');
  const without = ({ text }) => ({ ...JSON.parse(text), createdAt: null, updatedAt: null });
  assert.deepEqual(without(answer), without(own), 'the same as with the right choice');
  assert.match(answer.cookie, /edwind_current_org=[^;]/, 'and that is the choice from now on');
});
