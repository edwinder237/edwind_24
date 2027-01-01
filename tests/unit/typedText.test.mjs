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

test('in each field that the search looks in, for a word and for two', async () => {
  const FIELDS = { projects: ['title', 'summary'], courses: ['title', 'summary', 'code'], curriculums: ['title', 'description'], participants: ['firstName', 'lastName', 'email'] };
  const found = async (q, kind) => (await callRoute(search, 'GET', { query: { q }, orgContext })).body.results[kind].map(({ id }) => id);
  for (const [kind, fields] of Object.entries(FIELDS)) {
    for (const field of fields) {
      const owner = kind === 'participants' ? { sub_organization: 1 } : { sub_organizationId: 1 };
      store.tables[kind] = ['O_K', 'OxK'].map((value, i) => ({ id: i + 1, title: 'Title', firstName: 'First', lastName: 'Last', email: `${i}@example.test`, isActive: true, ...owner, [field]: value }));
      assert.deepEqual(await found('o_k', kind), [1], `${kind} ${field}`);
    }
  }
  store.tables.participants = [['O_K', 'Le%e'], ['OxK', 'Le%e'], ['O_K', 'Lexe']].map(([firstName, lastName], i) => ({ id: i + 1, firstName, lastName, sub_organization: 1 }));
  assert.deepEqual(await found('le%e o_k', 'participants'), [1]);
});

test('the people with a role', async () => {
  store.tables.system_roles = [{ id: 1, slug: 'project_manager', name: 'A' }, { id: 2, slug: 'projectxmanager', name: 'B' }];
  store.tables.user = [1, 2].map((n) => ({ id: `u${n}`, workos_user_id: `w${n}`, name: 'N', email: `x${n}@example.test`, sub_organizationId: 1, isActive: true }));
  store.tables.organization_memberships = [['u1', 'team_admin'], ['u2', 'teamxadmin']].map(([userId, workos_role], i) => ({ id: `m${i}`, userId, organizationId: 'org', workos_role, status: 'active' }));
  store.tables.user_role_assignments = [1, 2].map((n) => ({ id: `a${n}`, userId: `u${n}`, organizationId: 'org', roleId: n, isActive: true }));
  const found = async (query) => (await callRoute(people, 'GET', { query, orgContext: { ...orgContext, isAdmin: true } })).body.users.map(({ id }) => id);
  for (const field of ['role', 'appRole']) assert.deepEqual(await found({ [field]: '%' }), [], `${field}: "%" is no role`);
  assert.deepEqual([await found({ role: 'Team_Admin' }), await found({ appRole: 'PROJECT_manager' })], [['u1'], ['u1']]);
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
