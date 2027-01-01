// Run with: node --test tests/unit/mailWebhookRoute.test.mjs
// Signed events through the real route, as the mail service sends them: what became of a mail is marked in our list of
// sent mails, and the answer tells the service whether to send the event again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Readable } from 'node:stream';
import { Webhook } from 'svix';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const SECRET = `whsec_${Buffer.from('made-up-made-up-made-up').toString('base64')}`;
process.env.RESEND_WEBHOOK_SECRET = SECRET;

let store;
let lines;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/webhooks/resend.js');
const { errorHandler, setFailureLogger } = await import('../../src/lib/errors/index.js');
setFailureLogger((await import('../../src/lib/errors/errorLog.js')).logFailure);
test.beforeEach((t) => {
  lines = [];
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...parts) => { lines.push(JSON.stringify(parts)); });
  store = createSchemaDb({ email_logs: [{ id: 1, resendEmailId: 'mail-1', deliveryStatus: null }, { id: 2, resendEmailId: 'mail-2', deliveryStatus: null }, { id: 3, resendEmailId: null, deliveryStatus: null }] });
});

const marks = () => store.tables.email_logs.map(({ deliveryStatus }) => deliveryStatus);
const send = async (event, { secret = SECRET } = {}) => {
  const body = JSON.stringify(event);
  const now = new Date();
  const headers = { 'svix-id': 'msg_1', 'svix-timestamp': String(Math.floor(now / 1000)), 'svix-signature': new Webhook(secret).sign('msg_1', now, body) };
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', url: '/api/webhooks/resend', headers });
  const res = makeRes();
  await route.POST(req, res).catch((error) => errorHandler(error, req, res)); // as createHandler does
  return res.statusCode;
};
const HOUR = 60 * 60 * 1000;
const event = (type, email_id, age = HOUR) => ({ type, created_at: new Date(Date.now() - age).toISOString(), data: { email_id } });

test('what became of a mail is marked, and something that says less doesn\'t take its place', async () => {
  for (const [type, mark] of [['opened', 'opened'], ['delivered', 'delivered'], ['clicked', 'delivered'], ['bounced', 'bounced'], ['delivered', 'bounced'], ['sent', 'bounced']]) {
    assert.equal(await send(event(`email.${type}`, 'mail-1')), 200);
    assert.deepEqual(marks(), [mark, null, null], type);
  }
});

test('the number of a mail is a text, or nothing is marked', async () => {
  for (const id of [{ not: null }, ['mail-1'], 1, true, null, '', undefined]) assert.equal(await send(event('email.bounced', id)), 200);
  assert.equal(await send({ type: 'email.bounced' }), 200);
  assert.deepEqual(marks(), [null, null, null]);
});

test('the database fails while it is read or written: the event comes again, and is marked then', async () => {
  const { db } = store;
  for (const method of ['findFirst', 'updateMany']) {
    store.db = { ...db, email_logs: { ...db.email_logs, [method]: async () => { throw Object.assign(new Error('for person@example.test'), { code: 'P1001' }); } } };
    assert.equal(await send(event('email.delivered', 'mail-1')), 500, method);
  }
  assert.deepEqual(marks(), [null, null, null]);
  assert.match(lines.join(), /P1001/);
  assert.doesNotMatch(lines.join(), /example\.test/);
  store.db = db;
  assert.equal(await send(event('email.delivered', 'mail-1')), 200);
  assert.deepEqual(marks(), ['delivered', null, null]);
});

test('a mail that isn\'t written down yet: the event comes again, and is marked then', async () => {
  const delivered = event('email.delivered', 'mail-4', 1000);
  assert.deepEqual([await send(delivered), marks()], [503, [null, null, null]]);
  store.tables.email_logs.push({ id: 4, resendEmailId: 'mail-4', deliveryStatus: null });
  assert.deepEqual([await send(delivered), marks()], [200, [null, null, null, 'delivered']]);
});

test('a mail that is never written down: the event isn\'t asked for again once it is some minutes old', async () => {
  const answers = [];
  for (const age of [0, 5 * 1000, 5 * 60 * 1000]) answers.push(await send(event('email.delivered', 'mail-9', age)));
  assert.deepEqual(answers, [503, 503, 200]);
  for (const created_at of [undefined, null, 'x', {}, new Date(Date.now() + 24 * HOUR).toISOString()]) {
    assert.equal(await send({ ...event('email.delivered', 'mail-9'), created_at }), 200, String(created_at));
  }
  assert.equal(await send(event('email.sent', 'mail-9', 0)), 200, 'nothing to mark');
  assert.equal(await send(event('email.delivered', { not: null }, 0)), 200);
  assert.deepEqual(marks(), [null, null, null]);
});

test('a wrong signature is refused, and nothing is marked', async () => {
  assert.equal(await send(event('email.bounced', 'mail-1'), { secret: `whsec_${Buffer.from('another-another-another').toString('base64')}` }), 400);
  assert.deepEqual(marks(), [null, null, null]);
});
