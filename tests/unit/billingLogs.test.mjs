// Run with: node --test tests/unit/billingLogs.test.mjs
// What the billing code logs of a failure: its facts (errorLog.js), not the words of Stripe or the
// database, which can hold a customer's name, address or ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'made_up';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };
let store;
useAsSharedClient(() => store);

const FOLDERS = ['src/lib/features/', 'src/lib/stripe/', 'src/pages/api/subscriptions/'];

test('no log line of the billing code holds an error or its message', () => {
  let logged = 0;
  for (const folder of FOLDERS) {
    for (const file of readdirSync(folder)) {
      const code = readFileSync(folder + file, 'utf8');
      logged += code.match(/\blogFailure\(/g)?.length ?? 0;
      for (const [call] of code.matchAll(/console\.\w+\([\s\S]*?\);/g)) assert.doesNotMatch(call, /\w*([eE]rr|[eE]rror)(\)|\?|\.|,)/, `${folder}${file}: log it with logFailure`);
    }
  }
  assert.ok(logged > 35, `only ${logged} found: is this still where the billing code is?`);
});

test('a failed request logs its route and kind, and none of the error\'s words', async () => {
  for (const [path, method] of [['cancel', 'POST'], ['reactivate', 'POST']]) {
    const { default: route } = await import(`../../src/pages/api/subscriptions/${path}.js`);
    store = createSchemaDb(twoOrganizations());
    store.db = failingAt(store.db, 1, Object.assign(new Error('Ana Diaz, ana@example.test'), { code: 'P2024' }));
    const lines = [];
    const { error } = console;
    console.error = (...parts) => lines.push(parts);
    try {
      await route[method]({ method, url: `/api/subscriptions/${path}?email=ana@example.test`, query: { email: 'ana@example.test' }, body: {}, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: {} }, makeRes());
    } finally { console.error = error; }
    const [, facts] = lines.at(-1);
    assert.deepEqual([facts.route, facts.method, facts.kind, facts.reason], [`/api/subscriptions/${path}`, method, 'Error', 'P2024']);
    assert.doesNotMatch(JSON.stringify(lines), /ana|diaz/i);
  }
});
