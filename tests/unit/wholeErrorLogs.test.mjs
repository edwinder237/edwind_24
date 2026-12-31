// Run with: node --test tests/unit/wholeErrorLogs.test.mjs
// Server code must not log a whole error in any form, nor its message, its
// stack or a provider's reply: they can carry a database's or provider's
// values. tests/helpers/wholeErrorLogs.mjs says what counts. The places that still do are
// listed in wholeErrorLogs.baseline.json and errorMessageLogs.baseline.json,
// and those lists may only get shorter: a new place, or more places in a
// listed file, fails. When you fix some, lower or remove the file's entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { findErrorMessageLogs, findWholeErrorLogs } from '../helpers/wholeErrorLogs.mjs';

const root = new URL('../../', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('./wholeErrorLogs.baseline.json', import.meta.url), 'utf8'));
const messageBaseline = JSON.parse(await readFile(new URL('./errorMessageLogs.baseline.json', import.meta.url), 'utf8'));

// Folders whose server logs give the facts only: none of them may come back
// on either list.
const CLEAN = [
  'src/lib/ai/', 'src/lib/api/', 'src/lib/calendar/', 'src/lib/email/', 'src/lib/utils/',
  'src/lib/r2-client.js', 'src/lib/r2-client-simple.js', 'src/lib/r2-client-cloudflare.js', 'src/lib/r2-upload.js',
  'src/pages/api/admin/', 'src/pages/api/ai/', 'src/pages/api/calendar/', 'src/pages/api/calendar-integrations/',
  'src/pages/api/curriculum-surveys/', 'src/pages/api/internal/', 'src/pages/api/maps/', 'src/pages/api/organization/',
  'src/pages/api/organization-tools/', 'src/pages/api/public/', 'src/pages/api/training-recipients/',
  'src/pages/api/user/', 'src/pages/api/webhooks/',
  'src/pages/api/events/', 'src/pages/api/groups/', 'src/pages/api/participants/', 'src/pages/api/projects/',
];

test('no new place in server code logs a whole error', async () => {
  const found = await findWholeErrorLogs(root);
  const added = Object.entries(found)
    .filter(([file, count]) => count > (baseline[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} (listed: ${baseline[file] ?? 0})`);
  assert.deepEqual(added, [], 'log the facts instead: logFailure from src/lib/errors/errorLog.js, or reasonOf(error)');
});

test('no new place in server code logs an error\'s message or stack', async () => {
  const found = await findErrorMessageLogs(root);
  const added = Object.entries(found)
    .filter(([file, count]) => count > (messageBaseline[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} (listed: ${messageBaseline[file] ?? 0})`);
  assert.deepEqual(added, [], 'log the facts instead: logFailure from src/lib/errors/errorLog.js, or reasonOf(error)');
});

test('the folders already cleaned stay off both lists', () => {
  const listed = [...Object.keys(baseline), ...Object.keys(messageBaseline)]
    .filter((file) => CLEAN.some((folder) => file.startsWith(folder)));
  assert.deepEqual(listed, []);
});

test('the shared error handler and its logger are not on the list', () => {
  assert.equal(baseline['src/lib/errors/index.js'], undefined);
  assert.equal(baseline['src/lib/errors/errorLog.js'], undefined);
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
