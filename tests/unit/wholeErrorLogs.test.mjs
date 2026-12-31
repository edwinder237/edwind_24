// Run with: node --test tests/unit/wholeErrorLogs.test.mjs
// Server code must not log a whole error in any form, nor its message, its
// stack or a provider's reply: they can carry a database's or provider's
// values. tests/helpers/wholeErrorLogs.mjs says what counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { SERVER_PAGES, findErrorMessageLogs, findWholeErrorLogs } from '../helpers/wholeErrorLogs.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
const root = new URL('../../', import.meta.url);
const INSTEAD = 'log the facts instead: logFailure from src/lib/errors/errorLog.js, or reasonOf(error)';

// This route is being rewritten, and its log goes along with that. The list may only get shorter
const GOES_ALONG = ['src/pages/api/auth/password-reset.js'];

test('no place in server code logs a whole error', async () => {
  assert.deepEqual(SERVER_PAGES.filter((page) => !existsSync(new URL(page, root))), []);
  const found = Object.keys(await findWholeErrorLogs(root)).filter((file) => !GOES_ALONG.includes(file));
  assert.deepEqual(found, [], INSTEAD);
});

test('no place in server code logs an error\'s message or stack', async () => {
  assert.deepEqual(await findErrorMessageLogs(root), {}, INSTEAD);
});

test('a value that can\'t be read is not in the log, and the log says where it went wrong', async (t) => {
  const { deserializeClaims } = await import('../../src/lib/auth/claims.js');
  const lines = [];
  t.mock.method(console, 'error', (...parts) => lines.push(parts));
  assert.equal(deserializeClaims('somebody@example.test is no JSON'), null);
  assert.equal(lines.length, 1);
  const [[label, facts]] = lines;
  assert.equal(label, 'Failed to deserialize claims:');
  assert.equal(facts.kind, 'SyntaxError');
  assert.ok(facts.stack.some((frame) => frame.includes('claims.js')), JSON.stringify(facts));
  assert.doesNotMatch(JSON.stringify(lines), /somebody|example\.test/);
});

// One line of server code per case: what the lists must count, and what they must leave alone
const WHOLE = [
  "console.error('Failed:', error);",
  "console.warn('Failed', saveError)",
  "console.error(\n  'Failed:',\n  err\n);",
  "console.error(error, 'while saving');",
  "console.error(`Failed: ${error}`);",
  "console.error('Failed: ' + error);",
  "console.error(error + ' while saving');",
  "console.error('Failed:', String(error));",
  "console.error('Failed:', JSON.stringify(error, null, 2));",
  "console.error('Failed:', { error });",
  "console.error('Failed:', { id: 1, reason: err });",
  "console.error('Failed:', { ...error });",
  "console.error('Failed:', error.cause);",
  "console.error('Failed:', result.error);",
  "console.error('Failed:', { reason: answer?.error });",
  "try { save(); } catch (problem) { console.error('Failed:', problem); }",
  "promise.catch((oops) => console.error('Failed:', oops));",
  "logger.error('Failed:', error);",
  "this.logger.error('Failed:', error);",
  "promise.catch(console.error);",
];
const TEXT = [
  "console.error('Failed:', error.message);",
  "console.warn(`Failed: ${saveError?.message}`);",
  "console.error('Failed:', error.stack);",
  "console.error('Failed:', error.toString());",
  "console.error('Failed:', e.response.data);",
  "console.error('Failed:', error?.response?.data?.error);",
  "console.error('Failed:', error.rawData);",
  "logger.warn('Failed:', err.message);",
  "try { save(); } catch (problem) { console.error('Failed:', problem.message); }",
];
const SAFE = [
  "console.error('Failed:', reasonOf(error));",
  "console.error('Failed:', reasonOf(error instanceof Wrapped ? error.cause : error));",
  "console.error('Failed:', error?.code);",
  "console.error('Failed:', error?.name || 'error', error?.code || 'no code');",
  "console.error('Failed:', e.response.status);",
  "console.error('Failed:', error?.rawData?.code);",
  "console.error('Failed:', typeof error);",
  "console.error('Failed:', error instanceof TypeError);",
  "console.error('Failed:', { error: 'Could not save' });",
  "console.error('Failed: error, err and e.message in words');",
  "console.log('Count:', total);",
  "console.error('Failed:', response.message);",
  "console.error('Failed:', result.error?.code || 'unknown');",
  "logFailure('Failed:', error, req);",
  "logger.info('Saved', record.id);",
];

async function countIn(lines) {
  const { findWholeErrorLogs: findWhole, findErrorMessageLogs: findText } = await import('../helpers/wholeErrorLogs.mjs');
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { pathToFileURL } = await import('node:url');
  const dir = await mkdtemp(`${tmpdir()}/whole-error-`);
  try {
    await mkdir(`${dir}/src/lib`, { recursive: true });
    await writeFile(`${dir}/src/lib/sample.js`, lines.join('\n'));
    const root = pathToFileURL(`${dir}/`);
    return { whole: (await findWhole(root))['src/lib/sample.js'] ?? 0, text: (await findText(root))['src/lib/sample.js'] ?? 0 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('the detector finds a whole error wherever it stands, and in any form', async () => {
  for (const line of WHOLE) assert.deepEqual(await countIn([line]), { whole: 1, text: 0 }, line);
  assert.deepEqual(await countIn(WHOLE), { whole: WHOLE.length, text: 0 });
});

test('the detector finds an error\'s message, stack or a provider\'s reply', async () => {
  for (const line of TEXT) assert.deepEqual(await countIn([line]), { whole: 0, text: 1 }, line);
});

test('the detector leaves the facts alone', async () => {
  for (const line of SAFE) assert.deepEqual(await countIn([line]), { whole: 0, text: 0 }, line);
});
