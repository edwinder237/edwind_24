// Run with: node --test tests/unit/typesInLib.test.mjs
// The types in src/lib, checked by TypeScript (tsconfig.lib.json: JavaScript as it is, nothing emitted).
// Files with type errors today are listed in typesInLib.baseline.json with how many they have. That list may
// only get shorter: a file that isn't listed must have none, and a listed file may not get more.
// After a repair, lower or remove its line. To see the errors: npx tsc -p tsconfig.lib.json
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = JSON.parse(readFileSync(new URL('./typesInLib.baseline.json', import.meta.url), 'utf8'));

test('src/lib gets no new type errors', () => {
  const run = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.lib.json', '--pretty', 'false'], { cwd: root, encoding: 'utf8' });
  const lines = `${run.stdout}${run.stderr}`.split('\n').filter((line) => / error TS\d+/.test(line));
  assert.ok(run.status === 0 || lines.length > 0, `TypeScript did not run: ${run.stderr || run.stdout}`);
  const now = {};
  for (const line of lines) {
    const file = line.slice(0, line.indexOf('(')).replaceAll('\\', '/');
    now[file] = (now[file] ?? 0) + 1;
  }
  const worse = Object.entries(now).filter(([file, count]) => count > (baseline[file] ?? 0));
  assert.deepEqual(worse.map(([file, count]) => `${file}: ${count} (was ${baseline[file] ?? 0})`), [],
    `New type errors:\n${lines.filter((line) => worse.some(([file]) => line.startsWith(file))).join('\n')}`);
  const better = Object.entries(baseline).filter(([file, count]) => (now[file] ?? 0) < count);
  assert.deepEqual(better.map(([file]) => file), [], 'Fewer errors now: lower these lines in tests/unit/typesInLib.baseline.json.');
});
