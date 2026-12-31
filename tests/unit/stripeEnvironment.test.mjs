// Run with: node --test tests/unit/stripeEnvironment.test.mjs
// Which environment the server says it is, for what it makes and accepts at Stripe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { belongsToOrganization, currentEnvironment, environmentWarning } from '../../src/lib/stripe/stripeEnvironment.js';

const MODULE = fileURLToPath(new URL('../../src/lib/stripe/stripeEnvironment.js', import.meta.url));

/** Loads the module in a process of its own, as a server start does. */
function atStart(settings) {
  const { VERCEL_ENV, NODE_ENV, ...env } = process.env;
  const code = `const { currentEnvironment } = await import(${JSON.stringify(MODULE)}); console.log(currentEnvironment());`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', `console.warn = line => console.log('WARN ' + line); ${code}`], { env: { ...env, ...settings }, encoding: 'utf8' })
    .trim().split('\n').filter(Boolean);
}

test('only the host\'s exact words make it a preview or development', () => {
  for (const node of ['production', 'development', 'test', '']) {
    assert.equal(currentEnvironment({ host: 'preview', node }), 'preview');
    assert.equal(currentEnvironment({ host: 'development', node }), 'development');
  }
});

test('a production build is production, whatever else the host\'s value is', () => {
  for (const host of ['production', '', null, 'Preview', ' preview', 'local', 'staging', 'PRODUCTION']) {
    assert.equal(currentEnvironment({ host, node: 'production' }), 'production', String(host));
  }
});

test('local only when it is not a production build', () => {
  for (const node of ['development', 'test', '', null]) {
    for (const host of ['production', '', null, 'staging']) assert.equal(currentEnvironment({ host, node }), 'local');
  }
});

test('a missing or unknown value in production is logged in one line, at start', () => {
  assert.equal(environmentWarning({ host: 'production', node: 'production' }), null);
  assert.equal(environmentWarning({ host: 'preview', node: 'production' }), null);
  assert.equal(environmentWarning({ host: '', node: 'development' }), null);
  assert.match(environmentWarning({ host: '', node: 'production' }), /VERCEL_ENV is missing or unknown/);

  for (const settings of [{ NODE_ENV: 'production' }, { NODE_ENV: 'production', VERCEL_ENV: '' }, { NODE_ENV: 'production', VERCEL_ENV: 'other' }]) {
    const lines = atStart(settings);
    assert.deepEqual([lines.length, lines[1]], [2, 'production']);
    assert.match(lines[0], /^WARN VERCEL_ENV/);
  }
  assert.deepEqual(atStart({ NODE_ENV: 'production', VERCEL_ENV: 'production' }), ['production']);
  assert.deepEqual(atStart({ NODE_ENV: 'production', VERCEL_ENV: 'preview' }), ['preview']);
  assert.deepEqual(atStart({}), ['local']);
});

test('on the stored customer a subscription that names nobody counts, one that names another never', () => {
  const on = (customer, metadata) => belongsToOrganization({ customer, metadata: { environment: currentEnvironment(), ...metadata } }, 'org-a', 'cus_1');
  assert.equal(on('cus_1', {}), true);
  assert.equal(on({ id: 'cus_1' }, {}), true);
  assert.equal(on('cus_2', {}), false);
  assert.equal(on('cus_2', { organizationId: 'org-a' }), true);
  assert.equal(on('cus_1', { organizationId: 'org-b' }), false);
  assert.equal(on('cus_1', { environment: 'elsewhere' }), false);
  assert.equal(belongsToOrganization({ customer: undefined, metadata: {} }, 'org-a', undefined), false);
});
