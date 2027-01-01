// Run with: node --test tests/unit/typedText.test.mjs
// What somebody types in a search is looked for as typed: "%", "_" and "\" are signs like any other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'made-up';
let store;
useAsSharedClient(() => store);
const search = (await import('../../src/pages/api/search/global.js')).default;
const emailLog = (await import('../../src/pages/api/communications/email-log.js')).default;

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
