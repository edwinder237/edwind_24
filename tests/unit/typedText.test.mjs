// Run with: node --test tests/unit/typedText.test.mjs
// What somebody types in a search is looked for as typed: "%", "_" and "\" are signs like any other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
for (const name of ['STRIPE_SECRET_KEY', 'WORKOS_API_KEY', 'WORKOS_CLIENT_ID']) process.env[name] = 'made-up';
globalThis.fetch = async () => Response.json({ object: 'list', data: [], list_metadata: {} }); // the sign-in service knows nobody
let store;
useAsSharedClient(() => store);
const search = (await import('../../src/pages/api/search/global.js')).default;
const emailLog = (await import('../../src/pages/api/communications/email-log.js')).default;
const people = (await import('../../src/pages/api/admin/users/index.js')).default;
const organizations = (await import('../../src/pages/api/internal/organizations.js')).default;

const orgContext = { userId: 'user', organizationId: 'org', subOrganizationIds: [1] };
const TITLES = ['Sales 50% off', 'Sales 500 cars', 'Part_A', 'PartsA', 'C:\\parts'];
test.beforeEach(() => {
  store = createSchemaDb({
    organizations: [{ id: 'org', title: 'Org' }],
    sub_organizations: [{ id: 1, title: 'Sub', organizationId: 'org' }],
    courses: TITLES.map((title, i) => ({ id: i + 1, title, isActive: true, sub_organizationId: 1 })),
    participants: [{ id: 'p1', firstName: 'Ann', lastName: 'Lee', email: 'ann_lee@example.test', sub_organization: 1 }, { id: 'p2', firstName: 'Anna', lastName: 'Xu', email: 'annxlee@example.test', sub_organization: 1 }],
    email_logs: TITLES.map((subject, i) => ({ id: i + 1, subject, recipientEmail: 'a@example.test', sub_organizationId: 1, emailType: 'x', status: 'sent' }))
  });
});

for (const [typed, found] of [['50%', ['Sales 50% off']], ['part_', ['Part_A']], ['c:\\', ['C:\\parts']], ['SALES', ['Sales 50% off', 'Sales 500 cars']], ['%%', []]]) {
  test(`"${typed}" finds ${found.length === 0 ? 'nothing' : found.join(' and ')}`, async () => {
    const everywhere = await callRoute(search, 'GET', { query: { q: typed }, orgContext });
    assert.equal(everywhere.statusCode, 200, JSON.stringify(everywhere.body));
    assert.deepEqual(everywhere.body.results.courses.map((course) => course.title).sort(), found);
    const mails = await callRoute(emailLog, 'GET', { query: { search: typed }, orgContext });
    assert.equal(mails.statusCode, 200, JSON.stringify(mails.body));
    assert.deepEqual(mails.body.emails.map((mail) => mail.subject).sort(), found);
  });
}

test('a person is found by an address with "_", and nobody else with it', async () => {
  const { body } = await callRoute(search, 'GET', { query: { q: 'ann_lee@' }, orgContext });
  assert.deepEqual(body.results.participants.map((person) => person.id), ['p1']);
});

test('the people of an organization, by name and by address', async () => {
  store.tables.user = TITLES.map((name, i) => ({ id: `u${i}`, workos_user_id: `w${i}`, name, email: `x${i}@example.test`, sub_organizationId: 1, isActive: true }));
  Object.assign(store.tables.user[0], { email: 'ann_lee@example.test' });
  Object.assign(store.tables.user[1], { email: 'annxlee@example.test', firstName: 'O_K', lastName: 'Le%e' });
  Object.assign(store.tables.user[3], { firstName: 'OxK', lastName: 'Lexe' });
  const found = async (typed) => {
    const { statusCode, body } = await callRoute(people, 'GET', { query: { search: typed }, orgContext: { ...orgContext, isAdmin: true } });
    assert.equal(statusCode, 200, JSON.stringify(body));
    return body.users.map(({ id }) => id).sort();
  };
  assert.deepEqual([await found('part_'), await found('50%'), await found('ann_lee'), await found('o_k'), await found('le%'), await found('sales')], [['u2'], ['u0'], ['u0'], ['u1'], ['u1'], ['u0', 'u1']]);
});

test('the organizations in the owner console', async () => {
  store.tables.organizations.push(...TITLES.map((title, i) => ({ id: `o${i}`, title, status: 'active' })));
  const found = async (typed) => {
    const { statusCode, body } = await callRoute(organizations, 'GET', { query: { search: typed }, orgContext });
    assert.equal(statusCode, 200, JSON.stringify(body));
    return body.organizations.map(({ title }) => title).sort();
  };
  assert.deepEqual([await found('part_'), await found('50%'), await found('SALES')], [['Part_A'], ['Sales 50% off'], ['Sales 50% off', 'Sales 500 cars']]);
});
