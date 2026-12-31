// Run with: node --test tests/unit/feedbackSender.test.mjs
// A feedback mail names who is signed in, by their own record. No mail leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
process.env.RESEND_API_KEY = 'made-up-for-this-test';
process.env.RESEND_TO_EMAIL = 'team@edbahn.test';
let mails;
let store;
globalThis.fetch = async (url, { body }) => {
  assert.equal(new URL(url).pathname, '/emails');
  mails.push(JSON.parse(body));
  return Response.json({ id: 'made-up' });
};
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/feedback/index.js');

let visitor = 0;
async function send(body, userId = 'user_SAM') {
  mails = [];
  store = createSchemaDb({ user: [{ id: 'sam', workos_user_id: 'user_SAM', email: 'sam@one.test', username: 'sam', firstName: 'Sam', lastName: 'Rivers' }, { id: 'kim', workos_user_id: 'user_KIM', email: 'kim@one.test', username: 'kim', firstName: 'Kim', lastName: 'Lake' }] });
  const res = makeRes();
  await route.POST({ method: 'POST', url: '/', query: {}, headers: { 'x-forwarded-for': `made-up-${visitor++}` }, cookies: { workos_user_id: userId }, body }, res);
  return res.statusCode;
}

test('the name and the address are those of who is signed in, whatever the request says', async () => {
  const status = await send({ type: 'Question', message: 'Where do I find the agenda?', userName: 'Kim Lake', userEmail: 'kim@one.test', organizationName: 'One' });
  assert.equal(status, 200);
  assert.equal(mails.length, 1);
  assert.deepEqual([mails[0].to, mails[0].subject].flat(), ['team@edbahn.test', '[Feedback] Question: From Sam Rivers']);
  for (const shown of ['Sam Rivers', 'mailto:sam@one.test', 'Where do I find the agenda?', 'One']) assert.ok(mails[0].html.includes(shown), shown);
  assert.ok(!/kim/i.test(JSON.stringify(mails)));
});

test('somebody without a record can still write', async () => {
  assert.equal(await send({ type: 'Question', message: 'Where do I find the agenda?', userName: 'Kim Lake' }, 'user_NEW'), 200);
  assert.equal(mails[0].subject, '[Feedback] Question: From Unknown User');
});

test('nobody signed in, or something else than text: no mail', async () => {
  assert.equal(await send({ type: 'Question', message: 'Where do I find the agenda?' }, null), 401);
  assert.equal(mails.length, 0);
  for (const body of [{}, { type: 'Question' }, { type: 'Question', message: 'short' }, { type: 'Question', message: 5 }, { type: 'Question', message: ['Long enough to be sent'] }, { type: { a: 1 }, message: 'Long enough to be sent' }]) {
    assert.equal(await send(body), 400, JSON.stringify(body));
    assert.equal(mails.length, 0);
  }
});
