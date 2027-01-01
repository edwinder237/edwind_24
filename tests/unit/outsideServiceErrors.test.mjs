// Run with: node --test tests/unit/outsideServiceErrors.test.mjs
// What a person reads when an outside service (email, survey tools, AI) fails: plain words, never
// the service's own. Those can describe our account with it. They go to the logs.
// What the routes answer when the database fails is in otherOrganization.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { inspect } from 'node:util';
import { makeRes } from '../helpers/stubDb.mjs';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { SHIFT, twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// None is real, and nothing leaves this machine
for (const name of ['RESEND_API_KEY', 'WORKOS_API_KEY', 'STRIPE_SECRET_KEY', 'GOOGLE_GEMINI_API_KEY']) process.env[name] = 'made-up';
const SERVICE_WORDS = 'words of the service';
const DATABASE_WORDS = 'words of the database';
const refuse = () => { throw new Error(SERVICE_WORDS); };
let reply = refuse;
globalThis.fetch = async (request, options) => {
  const url = String(request?.url ?? request);
  if (url.endsWith(`/users/${OWN_CONTEXT.userId}`)) return Response.json({ object: 'user', id: OWN_CONTEXT.userId, email: 'own-user@example.test' });
  return reply(url, options);
};
http.request = refuse; https.request = refuse;
syncBuiltinESMExports();
// The pauses between two emails, a hundred times shorter; and no cache keeps this file running
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.setTimeout = (work, pause, ...rest) => setTimeout(work, pause / 100, ...rest);

let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const reset = () => { store = createSchemaDb(twoOrganizations()); };

async function call(path, method, values) {
  const { default: route } = await import(`../../src/pages/api/${path}.js`);
  const res = makeRes();
  const { log, error, warn } = console;
  const lines = [];
  // An error shows its stack (message included); the facts a log gives in its place show as they are
  const note = (...words) => { lines.push(words.map((word) => (word && typeof word === 'object' && !(word instanceof Error) ? JSON.stringify(word) : word?.stack ?? String(word))).join(' ')); };
  Object.assign(console, { log: note, error: note, warn: note });
  try {
    await route[method]({ method, url: '/', query: values, body: values, orgContext: structuredClone(OWN_CONTEXT), headers: {}, cookies: { workos_user_id: OWN_CONTEXT.userId }, db: createScopedDb(OWN_CONTEXT) }, res);
  } finally { Object.assign(console, { log, error, warn }); }
  return { status: res.statusCode, body: res.body, text: JSON.stringify(res.body), logged: lines.join('\n') };
}

const LINK = 'https://example.test/x';
const PERSON = { participants: [{ participant: { id: 'own-person' } }], projectId: 1301 };
const EMAILS = {
  'email/send-credentials-batch': { ...PERSON, credentials: [{ tool: 'Own tool' }] },
  'email/send-survey-batch': { ...PERSON, surveyUrl: LINK, surveyTitle: 'S' },
  'email/send-module-link': { eventId: 1951, moduleTitle: 'M', activityTitle: 'A', moduleUrl: LINK, participantIds: ['own-person'] },
  'projects/send-calendar-invites': { projectId: 1301, groupIds: [1901], events: [{ id: 1951 }] },
  'projects/send-calendar-invites-batch': { projectId: 1301, eventId: 1951, participantIds: ['own-person'] },
};
const TRY_AGAIN = 'The email could not be sent. Try again in a few minutes.';
const CHECK_FIRST = 'The email could not be sent. Check the address. If it is right, ask your administrator.';
const answers = (statusCode, name) => () => Response.json({ statusCode, name, message: SERVICE_WORDS }, { status: statusCode });
const FAILURES = {
  'refuses the address': [answers(422, 'validation_error'), CHECK_FIRST],
  'refuses our account': [answers(403, 'validation_error'), CHECK_FIRST],
  'has a fault': [answers(500, 'internal_server_error'), TRY_AGAIN],
  'cannot be reached': [refuse, TRY_AGAIN],
};
for (const [path, values] of Object.entries(EMAILS)) for (const [what, [failure, text]] of Object.entries(FAILURES)) {
  test(`${path}: the email service ${what}`, async () => {
    reset();
    reply = failure;
    const answer = await call(path, 'POST', values);
    const results = answer.body.results.flatMap((result) => result.eventResults ?? result);
    assert.deepEqual([...new Set(results.map(({ status, error }) => `${status}: ${error}`))], [`failed: ${text}`], answer.text);
    assert.match(answer.text, /Own|own-person@example\.test/, 'it says who did not get it');
    assert.doesNotMatch(answer.text, /words of|providerMessage/);
    const logged = store.tables.email_logs.filter((row) => row.status === 'failed');
    assert.ok(logged.length >= 1);
    if (failure !== refuse) assert.deepEqual([...new Set(logged.map((row) => row.errorMessage))], [SERVICE_WORDS], 'the email log keeps the reason');

    const list = await call('communications/email-log', 'GET', {});
    assert.ok(list.body.emails.some((email) => email.status === 'failed'));
    assert.doesNotMatch(list.text, /words of|errorMessage/);
  });
}

for (const path of Object.keys(EMAILS).filter((name) => name !== 'email/send-module-link')) { // it takes every failure as one of the service
  test(`${path}: something else goes wrong during a send`, async () => {
    reset();
    // An answer that can't be read, after the service took the mail
    const answered = { get id() { throw Object.assign(new TypeError(`${SERVICE_WORDS} own-person@example.test`), { code: 'E_MADE_UP' }); } };
    reply = () => Object.assign(Response.json({}), { json: async () => answered, text: async () => '{}' });
    const answer = await call(path, 'POST', EMAILS[path]);
    assert.deepEqual(answer.body.results.flatMap((result) => result.eventResults ?? result).map(({ status, error }) => [status, error]), [['failed', TRY_AGAIN]], answer.text);
    assert.doesNotMatch(answer.text, /words of/);
    assert.match(answer.logged, /An email was not sent: TypeError E_MADE_UP/);
    assert.doesNotMatch(answer.logged, /words of|own-person@/);
  });
}

test('the import of credentials: when the database fails nothing is saved, and the log has no access code', async (t) => {
  reset();
  const counted = { calls: 0 };
  const credentials = [{ email: 'own-person@example.test', toolId: 1861, username: 'someone', accessCode: 'made-up-code' }];
  store.db = failingAt(store.db, 0, null, counted);
  const good = await call('participants/bulk-upload-credentials', 'POST', { projectId: 1301, credentials });
  assert.equal(good.body.data?.summary.created, 1, good.text);
  let failed = 0;
  const { logFailure } = await import('../../src/lib/errors/errorLog.js');
  const logged = t.mock.method(console, 'error', () => {});
  for (let at = 1; at <= counted.calls; at += 1) {
    reset();
    store.db = failingAt(store.db, at, new Error('accessCode: "made-up-code"'));
      await assert.rejects(call('participants/bulk-upload-credentials', 'POST', { projectId: 1301, credentials }), (error) => {
      logFailure('A route failed', error, { method: 'POST', url: '/' });
      return true;
    }, `question ${at}`);
    assert.ok(!store.tables.toolAccesses.some(({ accessCode }) => accessCode === 'made-up-code'));
    failed += 1;
  }
  assert.ok(failed >= 4);
  const written = inspect(logged.mock.calls.map((one) => one.arguments), { depth: 9 });
  assert.match(written, /A route failed/);
  assert.doesNotMatch(written, /made-up-code/);});

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SURVEYS = {
  google_forms: { formUrl: 'https://docs.google.com/forms/d/made-up/edit' },
  typeform: { formUrl: 'https://made-up.typeform.com/to/made-up', apiKey: 'made-up' },
};
for (const [provider, providerConfig] of Object.entries(SURVEYS)) {
  test(`survey results: ${provider} cannot be reached`, async () => {
    process.env.GOOGLE_SERVICE_ACCOUNT_KEY = JSON.stringify({ type: 'service_account', client_email: 'made-up@example.test', private_key: privateKey });
    reset();
    reply = refuse;
    Object.assign(store.tables.curriculum_surveys.find((row) => row.id === 1813), { provider, providerConfig });
    const answer = await call('curriculum-surveys/results/fetch', 'GET', { surveyId: '1813' });
    assert.equal(answer.body.success, false, answer.text);
    assert.match(answer.body.error, /^The form could not be read from (Google|Typeform)\. Check its link and .*, then try again\.$/);
    assert.doesNotMatch(answer.text, /words of/);
  });
}

for (const [what, value] of [['missing', undefined], ['not readable', 'made-up']]) {
  test(`survey results: the setting is ${what}`, async () => {
    if (value) process.env.GOOGLE_SERVICE_ACCOUNT_KEY = value; else delete process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
    reset();
    Object.assign(store.tables.curriculum_surveys.find((row) => row.id === 1813), { provider: 'google_forms', providerConfig: SURVEYS.google_forms });
    const answer = await call('curriculum-surveys/results/fetch', 'GET', { surveyId: '1813' });
    assert.deepEqual([answer.body.success, answer.body.error], [false, "Survey results aren't set up yet. Ask your administrator."]);
    assert.doesNotMatch(answer.text, /GOOGLE|console\.cloud/);
    assert.match(answer.logged, /GOOGLE_SERVICE_ACCOUNT_KEY is not/, 'the log names the setting');
  });
}

// The sign-in service. `membership` is what it answers about people before the step that fails
const membership = { object: 'organization_membership', id: 'm-1', user_id: 'own-workos-user-2', organization_id: OWN_CONTEXT.workosOrgId, status: 'active', role: { slug: 'member' } };
const failsAt = (path, status = 500, body = {}) => (url) => {
  if (url.includes(path)) return Response.json({ message: SERVICE_WORDS, ...body }, { status });
  return Response.json({ object: 'list', data: [membership], list_metadata: {} });
};
const INVITE = { email: 'new@example.test', firstName: 'N', lastName: 'N', role: 'member', sub_organizationId: 1001 };
const NOT_SENT = 'The invitation could not be sent. Try again in a few minutes.';
// What the log keeps: the reason. About an invitation or a role only a status or a code, because the words can name the person.
const SIGN_IN_SERVICE = [
  ['admin/users/invite', 'POST', INVITE, failsAt('/invitations'), 500, NOT_SENT, /^[^@]*error: 500$/],
  ['admin/users/invite', 'POST', INVITE, failsAt('/invitations', 422), 400, 'The invitation could not be sent. Check the email address and the role.', /^[^@]*error: 422$/],
  ['admin/users/[id]/role', 'PUT', { id: 'own-user-2', role: 'admin' }, failsAt('/organization_memberships/m-1'), 500, 'The role could not be changed. Try again in a few minutes.', /^(?![\s\S]*words of the service)(?:PUT .* didn't get: .*\n)?WorkOS role update error: .*"reason":"500"/],
  ['auth/password-reset', 'POST', {}, failsAt('/password_reset'), 500, 'The email to reset your password could not be sent. Try again in a few minutes.'],
];
for (const [path, method, values, failure, status, text, kept = /words of the service/] of SIGN_IN_SERVICE) {
  test(`${path}: the sign-in service fails, "${text}"`, async () => {
    reset();
    reply = failure;
    const answer = await call(path, method, values);
    assert.deepEqual([answer.status, answer.body], [status, { error: text }]);
    assert.match(answer.logged, kept, 'the log keeps the reason');
    assert.ok(!store.tables.user.some((row) => row.email === INVITE.email));
  });
}

test('the list of users: a member of several organizations has the role of this one', async () => {
  reset();
  store.tables.organization_memberships = []; // so the sign-in service is asked
  const elsewhere = { ...membership, id: 'm-2', organization_id: 'foreign-workos-org', role: { slug: 'owner' } };
  const answered = async (data) => {
    reply = (url) => Response.json(url.includes('/users/') ? { object: 'user', id: 'own-workos-user-2', email: 'own-user-2@example.test' } : { object: 'list', data, list_metadata: {} });
    const { body, text } = await call('admin/users/index', 'GET', {});
    return (body.users ?? assert.fail(text)).find((row) => row.id === 'own-user-2').role;
  };
  assert.equal(await answered([elsewhere, membership]), 'member');
  assert.notEqual(await answered([elsewhere]), 'owner');
});

test('the usage page: the sign-in service cannot be reached', async () => {
  reset();
  reply = refuse;
  store.db.user.groupBy = async () => []; // the stand-in database has none
  const answer = await call('internal/usage/workos', 'GET', {});
  assert.equal(answer.status, 200, answer.text);
  assert.match(answer.text, /WorkOS could not be reached\. The figures come from our own database\./);
  assert.doesNotMatch(answer.text, /words of/);
});

test('an invitation goes out only after the part of the organization is checked', async () => {
  const sent = [];
  reply = (url) => { sent.push(url); return Response.json({ object: 'invitation', id: 'i-1', email: INVITE.email, state: 'pending', expires_at: '2030-01-01T00:00:00Z' }); };
  for (const sub_organizationId of [1001 + SHIFT, 999999]) {
    reset();
    const answer = await call('admin/users/invite', 'POST', { ...INVITE, sub_organizationId });
    assert.deepEqual([answer.status, answer.body.error, sent], [400, 'Sub-organization does not belong to your organization', []]);
    assert.ok(!store.tables.user.some((row) => row.email === INVITE.email));
  }
  const good = await call('admin/users/invite', 'POST', INVITE);
  assert.deepEqual([good.status, sent.length], [200, 1], good.text);
  assert.equal(store.tables.user.find((row) => row.email === INVITE.email).sub_organizationId ?? 1001, 1001);
});

/** The usage log is written after the answer */
const usageIsWritten = async () => { for (let turn = 0; turn < 3; turn += 1) await new Promise(setImmediate); };
/** Why the usage log says that it went wrong */
async function usageReasons() {
  await usageIsWritten();
  return store.tables.usage_logs.map(({ errorCode }) => errorCode);
}

const SUMMARY = { candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({ keyHighlights: ['One'], challenges: ['Two'] }) }] } }] };
const NOTES = { sessionNotes: 'The notes of a whole day of training.' };
test('the AI summary: a database that fails before or after the service answered', async () => {
  reset();
  reply = () => Response.json(SUMMARY);
  const counted = { calls: 0 };
  store.db = failingAt(store.db, 0, null, counted);
  const good = await call('ai/summarize-session-notes', 'POST', NOTES);
  assert.deepEqual([good.status, good.body.data?.keyHighlights], [200, ['One']], good.text);

  const texts = [];
  for (let at = 1; at <= counted.calls; at += 1) {
    reset();
    store.db = failingAt(store.db, at, new Error(DATABASE_WORDS));
    const answer = await call('ai/summarize-session-notes', 'POST', NOTES).catch(() => ({ text: 'the wrapper answers' }));
    texts.push(answer.text);
  }
  assert.ok(texts.some((text) => text.includes('Failed to generate AI summary')), texts.join('\n'));
  assert.doesNotMatch(texts.join('\n'), /words of/);
  await usageIsWritten();
});

test('the AI summary: a service that is silent, before or in the middle of its answer, is left after ten seconds', async (t) => {
  const left = (signal) => new Promise((_, stop) => { signal?.addEventListener('abort', () => stop(signal.reason)); });
  for (const silent of [left, (signal) => ({ ok: true, json: () => left(signal) })]) {
    reset();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const seen = [];
    reply = (_, { signal } = {}) => {
      // Once the library waits for it
      setImmediate(() => { for (const ms of [9999, 1]) { t.mock.timers.tick(ms); seen.push(signal?.aborted); } });
      return silent(signal);
    };
    const answer = await call('ai/summarize-session-notes', 'POST', NOTES);
    t.mock.timers.reset();
    assert.deepEqual([answer.status, answer.body.error, answer.body.errorType], [504, 'AI request timed out. Please try again with shorter session notes.', 'timeout']);
    assert.deepEqual(seen, [false, true]);
    assert.deepEqual(await usageReasons(), ['timeout']);
  }
});

const AI_ERRORS = [
  ['API key not valid', 503, 'AI service is not configured. Please contact your administrator.'],
  ['quota used up', 429, 'AI service quota exceeded. Please try again later.'],
  ['model not found', 503, 'AI service is temporarily unavailable. The AI model may be updating. Please try again in a few minutes.'],
  ['permission missing', 503, 'AI service access denied. Please contact your administrator to verify API configuration.'],
  ['rate limit', 429, 'Too many requests. Please wait a moment and try again.'],
  ['Internal', 503, 'AI service is experiencing issues. Please try again in a few minutes.'],
  ['timeout', 504, 'AI request timed out. Please try again with shorter session notes.'],
  ['network', 502, 'Unable to connect to AI service. Please check your internet connection.'],
  ['anything else', 500, 'Unable to generate summary. Please try again or contact support if the issue persists.'],
];
for (const [words, status, text] of AI_ERRORS) {
  test(`the AI summary: the service says "${words}"`, async () => {
    reset();
    reply = () => { throw new Error(`${words}: ${SERVICE_WORDS}`); };
    const answer = await call('ai/summarize-session-notes', 'POST', NOTES);
    assert.deepEqual([answer.status, answer.body.error], [status, text]);
    assert.deepEqual(await usageReasons(), [answer.body.errorType]);
  });
}

const MAPS = { 'maps/autocomplete': { input: 'Main street' }, 'maps/place-details': { placeId: 'p-1' } };
for (const [path, query] of Object.entries(MAPS)) {
  test(`${path}: what goes wrong is counted with a short reason, never with the words of the service`, async () => {
    for (const [answer, reason] of [
      [() => { throw Object.assign(new TypeError(SERVICE_WORDS), { cause: Object.assign(new Error(SERVICE_WORDS), { name: 'ConnectTimeoutError' }) }); }, 'ConnectTimeoutError'],
      [() => new Response(`<p>${SERVICE_WORDS}</p>`), 'SyntaxError'],
      [() => Response.json({ status: 'OVER_QUERY_LIMIT', predictions: [] }), 'OVER_QUERY_LIMIT'],
      [() => Response.json({ status: SERVICE_WORDS, predictions: [] }), 'unknown'],
      [() => Response.json({ status: 'OK', predictions: [] }), null],
    ]) {
      reset();
      reply = answer;
      process.env.GOOGLE_MAPS_API_KEY = 'made-up';
      const { logged } = await call(path, 'GET', query);
      assert.deepEqual(await usageReasons(), [reason]);
      assert.doesNotMatch(logged, /words of/);
    }
  });
}
