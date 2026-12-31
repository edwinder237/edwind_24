// Run with: node --test tests/unit/wholeErrorLogs.test.mjs
// Server code must not log a whole error: its message can carry a
// database's or provider's values. The places that still do are listed in
// wholeErrorLogs.baseline.json, and that list may only get shorter: a new
// place, or more places in a listed file, fails. When you fix some, lower
// or remove the file's entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { findWholeErrorLogs } from '../helpers/wholeErrorLogs.mjs';

const root = new URL('../../', import.meta.url);
const baseline = JSON.parse(await readFile(new URL('./wholeErrorLogs.baseline.json', import.meta.url), 'utf8'));

test('no new place in server code logs a whole error', async () => {
  const found = await findWholeErrorLogs(root);
  const added = Object.entries(found)
    .filter(([file, count]) => count > (baseline[file] ?? 0))
    .map(([file, count]) => `${file}: ${count} (listed: ${baseline[file] ?? 0})`);
  assert.deepEqual(added, [], 'log the facts instead: logFailure from src/lib/errors/errorLog.js, or reasonOf(error)');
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
    ].join('\n'));
    const found = await find(pathToFileURL(`${dir}/`));
    assert.deepEqual(found, { 'src/lib/sample.js': 3 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
