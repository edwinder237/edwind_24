// Run with: node --test tests/unit/billingErrorFacts.test.mjs
// What the billing code's logs keep of a failure, so it can be found: the
// Stripe check's timeout by its code, and a webhook retry by our own fixed
// reason. Neither holds a customer's words.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.STRIPE_SECRET_KEY = 'made_up';
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.fetch = async () => { throw new Error('no test reaches the network'); };

const ORGANIZATION = 'org_made_up';
const ACTIVE = {
  id: 1, organizationId: ORGANIZATION, planId: 'professional', status: 'active',
  stripeCustomerId: 'cus_made_up', stripeSubscriptionId: 'sub_made_up',
  currentPeriodEnd: new Date(Date.now() + 86_400_000), plan: { planId: 'professional' },
  organization: { id: ORGANIZATION, title: 'Made-up Training Co', workos_org_id: 'org_w' },
};
globalThis.prisma = {
  subscriptions: { findUnique: async () => structuredClone(ACTIVE), update: async () => structuredClone(ACTIVE) },
  subscription_history: { create: async () => ({}) },
};

const { getOrgSubscription } = await import('../../src/lib/features/subscriptionService.js');
const { organizationSync } = await import('../../src/lib/stripe/webhookHandlers.js');
const { RetryableWebhookError } = await import('../../src/lib/stripe/webhookProcessor.js');
const { OWN_REASONS } = await import('../../src/lib/errors/errorLog.js');
const sync = (await import('../../src/pages/api/subscriptions/sync.js')).default;

function capture() {
  const lines = [];
  const { error } = console;
  console.error = (...parts) => lines.push(parts);
  return { lines, done: () => { console.error = error; } };
}

test('the Stripe check that takes too long is logged by its code', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(organizationSync, 'syncOrganization', () => new Promise(() => {}));
  const log = capture();
  try {
    const waiting = getOrgSubscription(ORGANIZATION, true);
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(5000);
    const subscription = await waiting;
    assert.equal(subscription.status, 'active', 'the page goes on with what is stored');
  } finally { log.done(); }
  const [label, facts] = log.lines.find(([label]) => /\[VERIFY\]/.test(label));
  assert.match(label, /Stripe verification failed/);
  assert.equal(facts.reason, 'STRIPE_TIMEOUT');
});

test('a webhook retry without a code is logged with our own fixed reason', async () => {
  for (const reason of ['row_changed_meanwhile', 'stripe_request_failed']) {
    mock.method(organizationSync, 'syncOrganization', async () => { throw new RetryableWebhookError(reason); });
    const log = capture();
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    try {
      await sync.POST({ method: 'POST', url: '/api/subscriptions/sync', query: {}, body: {}, orgContext: { organizationId: ORGANIZATION, userId: 'user_1' } }, res);
    } finally { log.done(); mock.restoreAll(); }
    assert.equal(res.statusCode, 502);
    const [, facts] = log.lines.at(-1);
    assert.deepEqual([facts.route, facts.kind, facts.reason, facts.detail], ['/api/subscriptions/sync', 'RetryableWebhookError', 'RetryableWebhookError', reason]);
  }
});

test('every webhook retry gives one of our own fixed reasons', () => {
  const thrown = [];
  for (const folder of ['src/lib/stripe/', 'src/lib/features/', 'src/pages/api/subscriptions/', 'src/pages/api/webhooks/']) {
    for (const file of readdirSync(folder, { recursive: true }).filter((name) => /\.js$/.test(name))) {
      const code = readFileSync(folder + file, 'utf8');
      for (const [, first] of code.matchAll(/new RetryableWebhookError\(\s*([^,)]*)/g)) thrown.push([`${folder}${file}`, first.trim()]);
    }
  }
  assert.ok(thrown.length >= 2, 'is this still where the webhook code is?');
  for (const [file, first] of thrown) {
    const word = first.match(/^'([a-z_]+)'$/)?.[1];
    assert.ok(word && OWN_REASONS.includes(word), `${file}: new RetryableWebhookError(${first}) must give one of OWN_REASONS in errorLog.js`);
  }
});
