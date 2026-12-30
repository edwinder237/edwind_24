// Run with: node --test tests/unit/webhookRequest.test.mjs
// The signature is checked with the real Stripe library. It is local arithmetic: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { handleStripeWebhookRequest } from '../../src/lib/stripe/webhookRequest.js';
import { RetryableWebhookError } from '../../src/lib/stripe/webhookProcessor.js';

const stripe = new Stripe('sk_test_placeholder');
const SECRET = 'whsec_test_placeholder';

const payload = JSON.stringify({
  id: 'evt_1',
  object: 'event',
  type: 'customer.subscription.updated',
  data: { object: { id: 'sub_x', customer_email: 'person@example.com' } }
});

function signed(body = payload, secret = SECRET, timestamp = Math.floor(Date.now() / 1000)) {
  return stripe.webhooks.generateTestHeaderString({ payload: body, secret, timestamp });
}

function quietLog() {
  const lines = [];
  return {
    lines,
    info: (...args) => lines.push(args),
    error: (...args) => lines.push(args)
  };
}

function request(overrides = {}) {
  const calls = [];
  const log = quietLog();
  const params = {
    rawBody: payload,
    signature: signed(),
    secret: SECRET,
    constructEvent: (body, signature, secret) => stripe.webhooks.constructEvent(body, signature, secret),
    processEvent: async event => {
      calls.push(event);
      return { outcome: 'updated' };
    },
    log,
    ...overrides
  };
  return { params, calls, log };
}

test('a correctly signed event is processed before the answer', async () => {
  const { params, calls } = request();

  const answer = await handleStripeWebhookRequest(params);

  assert.deepEqual(answer, { status: 200, body: { received: true } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'evt_1');
});

test('a wrong signature is refused and nothing is processed', async () => {
  const { params, calls } = request({ signature: signed(payload, 'whsec_someone_else') });

  const answer = await handleStripeWebhookRequest(params);

  assert.deepEqual(answer, { status: 400, body: { error: 'Invalid request' } });
  assert.equal(calls.length, 0);
});

test('a changed body is refused', async () => {
  const { params, calls } = request({ rawBody: payload.replace('sub_x', 'sub_y') });

  const answer = await handleStripeWebhookRequest(params);

  assert.equal(answer.status, 400);
  assert.equal(calls.length, 0);
});

test('an event older than the allowed window is refused', async () => {
  const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
  const { params, calls } = request({ signature: signed(payload, SECRET, tenMinutesAgo) });

  const answer = await handleStripeWebhookRequest(params);

  assert.equal(answer.status, 400);
  assert.equal(calls.length, 0);
});

test('a missing signature header is refused', async () => {
  const { params, calls } = request({ signature: undefined });

  const answer = await handleStripeWebhookRequest(params);

  assert.deepEqual(answer, { status: 400, body: { error: 'Invalid request' } });
  assert.equal(calls.length, 0);
});

test('a missing signing secret refuses every request', async () => {
  const { params, calls } = request({ secret: undefined });

  const answer = await handleStripeWebhookRequest(params);

  assert.equal(answer.status, 500);
  assert.equal(calls.length, 0);
});

test('a passing failure answers 500 so the event is sent again', async () => {
  const { params } = request({
    processEvent: async () => {
      throw new RetryableWebhookError('stripe_request_failed', 'StripeConnectionError');
    }
  });

  const answer = await handleStripeWebhookRequest(params);

  assert.deepEqual(answer, { status: 500, body: { error: 'Temporary failure' } });
});

test('a database failure answers 500 without repeating the error text', async () => {
  const { params, log } = request({
    processEvent: async () => {
      throw Object.assign(new Error('relation "subscriptions" of host db.internal failed for person@example.com'), {
        name: 'PrismaClientKnownRequestError',
        code: 'P1001'
      });
    }
  });

  const answer = await handleStripeWebhookRequest(params);
  const written = JSON.stringify([answer, log.lines]);

  assert.equal(answer.status, 500);
  assert.ok(!written.includes('person@example.com'));
  assert.ok(!written.includes('db.internal'));
  assert.ok(written.includes('P1001'));
  assert.ok(written.includes('evt_1'));
});

test('an event with nothing to do answers 200 and logs one line', async () => {
  const { params, log } = request({
    processEvent: async () => ({ outcome: 'ignored', reason: 'unhandled_event_type' })
  });

  const answer = await handleStripeWebhookRequest(params);

  assert.deepEqual(answer, { status: 200, body: { received: true } });
  assert.equal(log.lines.length, 1);
  assert.ok(JSON.stringify(log.lines).includes('unhandled_event_type'));
});

test('no answer or log line carries the payload or the signature', async () => {
  const failing = request({ signature: signed(payload, 'whsec_someone_else') });
  const ignored = request({ processEvent: async () => ({ outcome: 'ignored', reason: 'no_matching_row' }) });

  const outputs = JSON.stringify([
    await handleStripeWebhookRequest(failing.params),
    failing.log.lines,
    await handleStripeWebhookRequest(ignored.params),
    ignored.log.lines
  ]);

  assert.ok(!outputs.includes('person@example.com'));
  assert.ok(!outputs.includes('whsec_'));
  assert.ok(!outputs.includes('t='));
});
