// Run with: node --test tests/unit/wholeErrorLogs.test.mjs
// Server code must not log a whole error, nor its message or stack: they can
// carry a database's or provider's values. The places that still do are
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

test('the detector finds a whole error and leaves the facts alone', async () => {
  const { findWholeErrorLogs: find } = await import('../helpers/wholeErrorLogs.mjs');
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { pathToFileURL } = await import('node:url');
  const dir = await mkdtemp(`${tmpdir()}/whole-error-`);
  try {
    await mkdir(`${dir}/src/lib`, { recursive: true });
    await writeFile(`${dir}/src/lib/sample.js`, [
      "console.error('Failed:', error);",
      "console.warn('Failed', saveError)",
      "console.error(\n  'Failed:',\n  err\n);",
      "console.error('Failed:', reasonOf(error));",
      "console.error('Failed:', error?.code);",
      "console.log('Count:', total);",
      "console.error('Failed:', error.message);",
      "console.warn(`Failed: ${saveError?.message}`);",
      "console.error('Failed:', error.stack);",
      "console.error('Failed:', response.message);",
    ].join('\n'));
    const found = await find(pathToFileURL(`${dir}/`));
    assert.deepEqual(found, { 'src/lib/sample.js': 3 });
    const { findErrorMessageLogs: findMessages } = await import('../helpers/wholeErrorLogs.mjs');
    assert.deepEqual(await findMessages(pathToFileURL(`${dir}/`)), { 'src/lib/sample.js': 3 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
