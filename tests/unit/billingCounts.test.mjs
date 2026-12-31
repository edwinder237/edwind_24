// Run with: node --test tests/unit/billingCounts.test.mjs
// The organizations per billing state in the owner console. The query itself runs here, on SQLite
// in memory: it is written in the SQL that SQLite and PostgreSQL share.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.WORKOS_API_KEY = 'made_up';
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };
let store;
useAsSharedClient(() => store);
const { countBillingStates } = await import('../../src/lib/billing/billingCounts.js');
const { default: route } = await import('../../src/pages/api/internal/organizations.js');

/** [status, id at Stripe, what is different about the organization]; without a status there is no subscription */
const ORGANIZATIONS = [
  ['active', 'sub_1'], ['active', 'sub_2'], ['active', null], ['active', ''], ['active', null, { status: null }],
  ['trialing', 'sub_3'], ['trialing', null], ['trialing', null],
  ['past_due', 'sub_4'], ['unpaid', 'sub_5'], ['paused', 'sub_6'], ['incomplete', 'sub_7'], ['canceled', null], ['canceled', 'sub_8'], ['suspended', null],
  ['something_new', null], [null], [null],
  ['active', null, { status: 'inactive' }], [null, null, { status: 'inactive' }],
  ['active', 'sub_9', { deletedAt: '2026-01-01' }], [null, null, { deletedAt: '2026-01-01' }]
];

function database(organizations) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE "organizations" ("id", "status", "deletedAt"); CREATE TABLE "subscriptions" ("organizationId", "status", "stripeSubscriptionId")');
  organizations.forEach(([status, stripeId = null, { status: own = 'active', deletedAt = null } = {}], i) => {
    sqlite.prepare('INSERT INTO "organizations" VALUES (?, ?, ?)').run(i, own, deletedAt);
    if (status) sqlite.prepare('INSERT INTO "subscriptions" VALUES (?, ?, ?)').run(i, status, stripeId);
  });
  const asked = [];
  return {
    asked,
    $executeRaw: async (parts, ...values) => { asked.push([parts.join('?'), ...values]); },
    $queryRaw: async (query) => {
      asked.push('query');
      return sqlite.prepare(query.sql).all(...query.values).map((row) => ({ ...row, organizations: BigInt(row.organizations), atStripe: BigInt(row.atStripe) }));
    },
    $transaction: (work) => Promise.all(work)
  };
}
const row = (status, organizations, atStripe = null) => ({ status, atStripe, organizations });

test('every billing state once, without deleted and deactivated organizations', async () => {
  assert.deepEqual(await countBillingStates(database(ORGANIZATIONS)), [
    row('active', 2, true), row('active', 3, false), row('trialing', 1, true), row('trialing', 2, false),
    row('past_due', 1), row('unpaid', 1), row('paused', 1), row('incomplete', 1), row('canceled', 2), row('suspended', 1),
    row(null, 2), row('something_new', 1)
  ]);
});

test('a state that nobody is in is left out', async () => {
  assert.deepEqual(await countBillingStates(database([['active', 'sub_1']])), [row('active', 1, true)]);
  assert.deepEqual(await countBillingStates(database([])), []);
});

test('one query with a time limit', async () => {
  const db = database(ORGANIZATIONS);
  await countBillingStates(db);
  assert.deepEqual(db.asked, [["SELECT set_config('statement_timeout', ?, true)", '3000'], 'query']);
});

/** What the route answers, and what it logged */
async function ask(query, { fails = false } = {}) {
  const db = database(ORGANIZATIONS);
  if (fails) db.$queryRaw = async () => { throw Object.assign(new Error('name@example.test'), { code: 'P2010' }); };
  store = createSchemaDb({ organizations: [{ id: 'a', title: 'Company a', status: 'active' }] });
  store.db = Object.assign(Object.create(store.db), db);
  const lines = [];
  const { error } = console;
  console.error = (...parts) => lines.push(JSON.stringify(parts));
  const res = makeRes();
  try { await route.GET({ method: 'GET', url: '/api/internal/organizations', query, headers: {}, cookies: {} }, res); } finally { console.error = error; }
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.organizations.length, 1);
  return { billing: res.body.billing, log: lines.join(), asked: db.asked };
}

test('the route counts only when the page asks for it', async () => {
  assert.equal((await ask({ countBilling: 'true' })).billing.length, 12);
  for (const query of [{}, { countBilling: 'false' }, { search: 'Company' }]) {
    const { billing, asked } = await ask(query);
    assert.deepEqual([billing, asked], [undefined, []]);
  }
});

test('when it cannot be counted, the list is still shown and the log holds no address', async () => {
  const { billing, log } = await ask({ countBilling: 'true' }, { fails: true });
  assert.equal(billing, null);
  assert.match(log, /Counting the organizations per billing state failed/);
  assert.doesNotMatch(log, /example\.test/);
});
