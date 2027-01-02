// Run with: node --test tests/unit/contactForm.test.mjs
// The contact form and the feedback form write to the team, and to nobody else: with what was typed as
// text, and the contact form at most so many times a day. No mail leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const REAL_HANDLER = new URL('../../src/lib/api/createHandler.js', import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`export const resolve = (specifier, context, next) => /\\/lib\\/api\\/createHandler(\\.js)?$/.test(specifier)
  ? { url: ${JSON.stringify(REAL_HANDLER)}, shortCircuit: true } : next(specifier, context);`)}`);

for (const name of ['WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'WORKOS_COOKIE_PASSWORD', 'RESEND_API_KEY']) process.env[name] = 'made-up-for-this-test-'.repeat(3);
const TEAM = 'team@edbahn.test';
process.env.RESEND_TO_EMAIL = TEAM;
process.env.RESEND_FROM_EMAIL = 'EDBAHN <hello@edbahn.test>';

let mails;
let store;
let answer;
const logged = [];
globalThis.fetch = async (url, { body }) => {
  assert.equal(new URL(url).pathname, '/emails', 'no test reaches the network');
  mails.push(JSON.parse(body));
  return answer();
};
const { setInterval } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref(); // no cache keeps this file running
useAsSharedClient(() => store);
const { default: contact } = await import('../../src/pages/api/contact.js');
const { default: feedback } = await import('../../src/pages/api/feedback/index.js');
const { CONTACT_FORM, SIGN_IN, SIGN_UP } = await import('../../src/lib/signup/signupLimits.js');
const { sendContactForm, sendFeedback } = await import('../../src/lib/email/index.js');
const { CONTACT_FIELDS, readContactForm, replyAddress } = await import('../../src/lib/email/validators.js');
const { SESSION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const { createSessionToken } = await import('../../src/lib/auth/sessionToken.js');

let clock = Date.UTC(2027, 0, 4, 9);
let visitor = 0;
test.beforeEach((t) => {
  clock += 2 * 24 * 60 * 60 * 1000; // days apart, so that nothing is remembered from the test before
  t.mock.timers.enable({ apis: ['Date'], now: clock });
  logged.length = 0;
  for (const name of ['log', 'info', 'error', 'warn']) t.mock.method(console, name, (...line) => logged.push(line.map(String).join(' ')));
  mails = [];
  answer = () => Response.json({ id: 'made-up' });
  store = createSchemaDb({ user: [{ id: 'sam', workos_user_id: 'user_SAM', email: 'sam@one.test', username: 'sam', firstName: 'Sam', lastName: 'Rivers' }] });
});

const FORM = { name: 'Sam Rivers', email: 'Sam@One.test', company: 'One', subject: 'Product Demo', message: 'Could you show us\nthe agenda?' };
const FEEDBACK = { type: 'Question', message: 'Where do I find the agenda?', userName: 'Sam Rivers', userEmail: 'sam@one.test', organizationName: 'One' };
async function send(route, body, { method = 'POST', headers = {} } = {}) {
  const res = makeRes();
  await route({ method, url: '/', query: {}, body, headers: { 'x-forwarded-for': `made-up-${visitor++}`, ...headers } }, res);
  return { status: res.statusCode, body: res.body };
}
const signedIn = () => ({ headers: { cookie: `${SESSION_COOKIE_NAME}=${createSessionToken({ userId: 'user_SAM', sessionId: 'made-up' })}; csrf-token=made-up`, 'x-csrf-token': 'made-up' } });
const counted = () => (store.tables.usage_logs ?? []).filter((row) => row.success);

test('a message goes to the team in one mail, and nothing to who wrote it', async () => {
  const { status, body } = await send(contact, FORM);
  assert.deepEqual([status, body], [200, { success: true, message: 'Message sent successfully. We\'ll get back to you soon!', id: 'made-up' }]);
  assert.equal(mails.length, 1);
  const { html, ...mail } = mails[0];
  assert.deepEqual(mail, { from: 'EDBAHN <hello@edbahn.test>', to: [TEAM], subject: 'EDBAHN Contact Form: Product Demo', reply_to: 'sam@one.test' }, 'and no other header');
  for (const shown of ['Sam Rivers', 'href="mailto:sam@one.test"', '>One<', 'High Priority', 'Reply directly to this email', 'Could you show us\nthe agenda?']) assert.ok(html.includes(shown), shown);
});

test('what was typed stays text, in both mails', async () => {
  const typed = '"><b>x</b>\r\nBcc: kim@one.test <a href="https://elsewhere.test">y</a> &';
  await send(contact, { ...FORM, name: typed, company: typed, subject: typed, message: typed, email: 'sam?bcc=kim%40one.test&body=x@one.test' });
  await sendFeedback({ type: typed.slice(0, 40), message: typed, userName: typed, organizationName: typed, userEmail: 'sam@one.test?bcc=kim@one.test"><b>' });
  assert.equal(mails.length, 2);
  for (const { to, subject, html, ...rest } of mails) {
    assert.deepEqual([to, Object.keys(rest)], [[TEAM], ['from']]);
    assert.ok(!/[\r\n]/.test(subject), 'the subject is one line');
    assert.ok(!html.includes('<b>') && !html.includes('elsewhere.test">y'), 'no tag and no link of their own');
    assert.ok(html.includes('&quot;&gt;&lt;b&gt;x&lt;/b&gt;'));
    const links = [...html.matchAll(/href="([^"]*)"/g)].map(([, link]) => link);
    assert.ok(links.length > 0);
    for (const link of links) assert.match(link, /^mailto:[^?&\s]+$/, 'to one address, with nothing added');
  }
});

test('each step keeps to one line and to its length by itself', async () => {
  const lines = 'Sam\r\nRivers\u2028again';
  const { data, errors } = readContactForm({ ...FORM, name: lines, company: lines, subject: lines, message: ' Could you\nshow us? ' });
  assert.deepEqual([data, errors], [{ name: 'Sam Rivers again', email: 'sam@one.test', company: 'Sam Rivers again', subject: 'Sam Rivers again', message: 'Could you\nshow us?' }, []]);
  await sendContactForm({ ...FORM, subject: lines });
  await sendFeedback({ ...FEEDBACK, type: lines, userName: lines });
  assert.deepEqual(mails.map(({ subject }) => subject), ['EDBAHN Contact Form: Sam Rivers again', '[Feedback] Sam Rivers again: From Sam Rivers again']);
  // What comes along with a feedback is cut, not refused: nobody typed it
  await send(feedback, { ...FEEDBACK, organizationName: 'o'.repeat(5000) }, signedIn());
  assert.equal(Math.max(...mails[2].html.match(/o{20,}/g).map((run) => run.length)), 150);
});

test('an answer goes to the one address that was typed; when that isn\'t an ordinary one, the mail goes without it', async () => {
  for (const email of ['sam@one.test', 'sam.rivers+app@mail.one.test', "s_o'neil-1@one-two.test", `${'a'.repeat(64)}@one.test`, 'sam@one.xn--p1ai']) assert.equal(replyAddress(email), email);
  for (const email of [undefined, null, 5, ['sam@one.test'], '', 'sam', 'sam@one', 'no-email-1@no-email.invalid', 'a@one.test,b@one.test', 'a@one.test;b@one.test', 'a@one.test b@one.test', 'a@one.test\n', 'a@one.test\r\nBcc: b@one.test', 'Sam <a@one.test>', '"a"@one.test', 'a@b@one.test',
    'a..b@one.test', '.a@one.test', 'a.@one.test', 'sam?bcc=kim%40one.test@one.test', 'a\u0000@one.test', 'jos\u00e9@one.test', 'sam@\u00f6ne.test', 'sam@one..test', 'sam@one.test-', `${'a'.repeat(65)}@one.test`, `sam@${'one.'.repeat(70)}test`]) assert.equal(replyAddress(email), undefined, JSON.stringify(email));
  assert.equal((await send(contact, { ...FORM, email: 'jos\u00e9@one.test' })).status, 200);
  await sendContactForm({ ...FORM, email: 'a@one.test\r\nBcc: b@one.test' });
  for (const { html, ...mail } of mails) {
    assert.deepEqual(Object.keys(mail).sort(), ['from', 'subject', 'to']);
    assert.ok(html.includes('Write to Sam Rivers at') && !html.includes('Reply directly'));
  }
});

test('something missing, too long, or no text: a sentence for each, and no mail', async () => {
  for (const [field, most] of Object.entries(CONTACT_FIELDS)) {
    const label = field[0].toUpperCase() + field.slice(1);
    for (const value of [5, true, ['Long enough to be sent'], { a: 1 }]) {
      const { status, body } = await send(contact, { ...FORM, [field]: value });
      assert.deepEqual([status, body.code, body.details], [400, 'VALIDATION_ERROR', { fields: { [field]: `The ${field === 'email' ? 'email address' : field} can't be read` } }], `${field} ${value}`);
      assert.equal(readContactForm({ ...FORM, [field]: value }).errors[0], `${label} must be text`);
    }
    const long = field === 'email' ? `${'a'.repeat(most)}@one.test` : 'a'.repeat(most + 1);
    const { status, body } = await send(contact, { ...FORM, [field]: long });
    assert.deepEqual([status, body.error], [400, `${label} must be at most ${most} characters.`]);
    if (field !== 'email') assert.deepEqual(readContactForm({ ...FORM, [field]: 'a'.repeat(most) }).errors, [], `${field}: up to ${most}`);
  }
  for (const [given, error] of [
    [{ name: ' ' }, 'Name must be at least 2 characters.'], [{ email: '' }, 'Please provide a valid email address.'], [{ message: 'short' }, 'Message must be at least 10 characters.'],
    ...['sam', 'a@one.test,b@one.test', 'a@one.test;b@one.test', 'a@one.test b@one.test', 'a@one.test\nb@one.test', 'Sam <a@one.test>', '"a"@one.test'].map((email) => [{ email }, 'Please provide a valid email address.'])
  ]) assert.deepEqual(await send(contact, { ...FORM, ...given }).then(({ status, body }) => [status, body.error]), [400, error], JSON.stringify(given));
  for (const body of [undefined, null, 'text', 5, []]) assert.equal((await send(contact, body)).status, 400, String(body));
  for (const body of [undefined, null, 5, []]) assert.equal((await send(feedback, body, signedIn())).status, 400, String(body));
  for (const given of [{ type: '' }, { type: 5 }, { type: 'a'.repeat(51) }, { message: '' }, { message: 5 }, { message: ['Long enough to be sent'] }, { message: 'a'.repeat(2001) }]) {
    assert.equal((await send(feedback, { ...FEEDBACK, ...given }, signedIn())).status, 400, JSON.stringify(given));
  }
  assert.deepEqual([mails.length, counted().length], [0, 0]);
  const { company, subject, ...least } = FORM;
  assert.equal((await send(contact, least)).status, 200, 'the company and the subject may be left out');
});

test('so many messages in a day, for everybody together; the page then names the address to write to', async (t) => {
  const most = CONTACT_FORM.most.day;
  for (let i = 0; i < most; i += 1) assert.equal((await send(contact, FORM)).status, 200);
  for (let i = 0; i < 5; i += 1) {
    const { status, body } = await send(contact, FORM);
    assert.deepEqual([status, body.error, body.code], [503, 'We can\'t take messages here right now. Please write to support@edbahn.app.', 'SERVICE_UNAVAILABLE']);
  }
  assert.deepEqual([mails.length, store.tables.usage_logs.length], [most, most], 'nothing is written down for the refused ones');
  assert.deepEqual(logged, [`The contact form sent ${most} emails in an hour and ${most} in a day: no more for now`], 'one line');
  t.mock.timers.setTime(clock + 23 * 60 * 60 * 1000);
  assert.equal((await send(contact, FORM)).status, 503, 'the same day');
  t.mock.timers.setTime(clock + 25 * 60 * 60 * 1000);
  assert.equal((await send(contact, FORM)).status, 200, 'a day later');
  assert.ok(SIGN_UP.most.day + SIGN_IN.most.day + most <= 90, 'the app\'s other emails need the rest');
});

test('many at the same moment don\'t get past it', async () => {
  const answers = await Promise.all(Array.from({ length: 40 }, () => send(contact, FORM)));
  const sent = answers.filter(({ status }) => status === 200).length;
  assert.ok(sent <= CONTACT_FORM.most.day, `${sent} sent`);
  assert.deepEqual([mails.length, counted().length], [sent, sent]);
  assert.ok(answers.every(({ status }) => [200, 503].includes(status)));
});

test('what is counted says nothing about who wrote', async () => {
  await send(contact, FORM, { headers: { 'x-forwarded-for': '192.0.2.7' } });
  const [{ id, createdAt, ...row }] = store.tables.usage_logs;
  assert.deepEqual([Number.isInteger(id), new Date(createdAt).getTime()], [true, clock]);
  assert.deepEqual(Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined)), { provider: 'resend', action: 'contact_form', inputSize: 1, success: true, estimatedCostUsd: 0.001 });
});

test('a message that couldn\'t be sent isn\'t counted; one that can\'t be counted isn\'t sent', async () => {
  answer = () => Response.json({ name: 'validation_error', message: 'made up', statusCode: 422 }, { status: 422 });
  const { status, body } = await send(contact, FORM);
  assert.deepEqual([status, body.error], [500, 'Failed to send message. Please try again later.']);
  assert.deepEqual([mails.length, counted().length], [1, 0]);
  store.db.usage_logs.findMany = async () => { throw new Error('made up'); };
  assert.deepEqual(await send(contact, FORM).then((one) => [one.status, one.body.error]), [503, 'We can\'t take messages here right now. Please write to support@edbahn.app.']);
  assert.equal(mails.length, 1);
  assert.ok(!logged.some((line) => /one\.test|Rivers/i.test(line)), 'nothing about who wrote in the log');
});
