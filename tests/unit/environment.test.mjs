// Run with: node --test tests/unit/environment.test.mjs
// src/lib/environment.js is the list of every setting. This compares it with the code and with
// docs/keys.md, by name. No value is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';

register('../helpers/routeLoader.mjs', import.meta.url);
const { SETTINGS } = await import('../../src/lib/environment.js');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(`${ROOT}${file}`, 'utf8');
const LIST = 'src/lib/environment.js';

// Read by the code, not listed in docs/keys.md. A name can leave this list once it is there.
const NOT_IN_KEYS_FILE = ['CLOUDFLARE_ACCOUNT_ID', 'NEON_ORG_ID', 'R2_REGION', 'REACT_APP_VERSION',
  'RESEND_FREE_LIMIT', 'SESSION_SECRET', 'WORKOS_AUDIT_LOGS', 'WORKOS_CUSTOM_DOMAIN'];

/** The settings a piece of code reads, and the places where the name can't be told */
function settingsIn(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const names = [];
  const unclear = [];
  for (const [, name] of code.matchAll(/\benv\s*(?:\?\.|\.)\s*([A-Z][A-Z0-9_]*)\b/g)) names.push(name);
  for (const [, name] of code.matchAll(/\benv\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)/g)) names.push(name); // schema.prisma
  for (const [whole, key] of code.matchAll(/\benv\s*(?:\?\.)?\[([^\]]*)\]/g)) {
    // env['NAME'], or env[NAME_ENV] with `const NAME_ENV = 'NAME'` in the same file
    const name = /^\s*['"]([A-Z][A-Z0-9_]*)['"]\s*$/.exec(key)?.[1]
      ?? (/^\s*\w+\s*$/.test(key) ? new RegExp(`\\bconst ${key.trim()} = ['"]([A-Z][A-Z0-9_]*)['"]`).exec(code)?.[1] : undefined);
    if (name) names.push(name); else unclear.push(whole);
  }
  for (const [whole] of code.matchAll(/\{[^{}]*\}\s*=\s*process\.env\b/g)) unclear.push(whole);
  return { names, unclear };
}

const files = globSync(['src/**/*.{js,jsx,mjs,cjs,ts,tsx}', 'scripts/**/*.{js,mjs,cjs}', 'prisma/**/*.{js,prisma}', 'build-checks/**/*.cjs', '*.{js,mjs,cjs}'], { cwd: ROOT })
  .filter((file) => file !== LIST && file !== 'bundle_analyser.js'); // a tool to look at the build by hand
const readBy = new Map();
const unclear = [];
for (const file of files) {
  const found = settingsIn(read(file));
  for (const name of found.names) readBy.set(name, [...(readBy.get(name) ?? []), file]);
  for (const place of found.unclear) unclear.push(`${file}: ${place}`);
}
const names = Object.keys(SETTINGS);

test('the check sees every way to read a setting', () => {
  const found = (code) => settingsIn(code);
  assert.deepEqual(found("const a = process.env.ONE || process.env?.TWO; // process.env.NOT_READ").names, ['ONE', 'TWO']);
  assert.deepEqual(found('function f({ env = process.env } = {}) { return env.THREE; } /* env.NOT_READ */').names, ['THREE']);
  assert.deepEqual(found("const FOUR_ENV = 'FOUR'; const b = [env[FOUR_ENV], process.env['FIVE']];").names, ['FOUR', 'FIVE']);
  assert.deepEqual(found('url = env("SIX")').names, ['SIX']);
  assert.deepEqual(found("const at = 'https://example.test'; const c = process.env.SEVEN;").names, ['SEVEN']);
  assert.deepEqual(found('const d = process.env[name];').unclear, ['env[name]']);
  assert.deepEqual(found('const { EIGHT } = process.env;').unclear, ['{ EIGHT } = process.env']);
});

test('the code reads each setting by its name', () => {
  assert.ok(files.length > 900, `only ${files.length} files were read`);
  assert.deepEqual(unclear, [], 'write process.env.NAME, so that this check can see the name');
});

test('every setting the code reads is in the list', () => {
  const missing = [...readBy].filter(([name]) => !SETTINGS[name]).map(([name, where]) => `${name} (${where[0]})`);
  assert.deepEqual(missing, [], `add it to ${LIST} and to docs/keys.md`);
});

test('every setting in the list is read, or marked as unread', () => {
  // A setting marked unread may be read already: the mark can go in the next change
  assert.deepEqual(names.filter((name) => !readBy.has(name) && !SETTINGS[name].unread), [], `take it out of ${LIST}, or mark it unread while docs/keys.md still has it`);
});

test('docs/keys.md and the list name the same settings', () => {
  const inKeysFile = new Set(read('docs/keys.md').split('\n').filter((line) => line.startsWith('| edbahn |'))
    .flatMap((line) => [...line.split('|')[2].matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map(([, name]) => name)));
  assert.ok(inKeysFile.size > 30, `only ${inKeysFile.size} names were read`);
  assert.deepEqual([...inKeysFile].filter((name) => !SETTINGS[name]), [], `add it to ${LIST}, with unread: true if no code reads it yet`);
  assert.deepEqual(names.filter((name) => !inKeysFile.has(name) && !SETTINGS[name].setBy && !NOT_IN_KEYS_FILE.includes(name)), [], 'add it to docs/keys.md');
  assert.deepEqual(NOT_IN_KEYS_FILE.filter((name) => !SETTINGS[name]), []);
});

test('the list says which settings a browser can see, and none of them is a secret', async () => {
  const { default: config } = await import('../../next.config.js');
  const sent = new Set([...names.filter((name) => name.startsWith('NEXT_PUBLIC_')), ...Object.keys(config.env ?? {})]);
  assert.deepEqual(names.filter((name) => SETTINGS[name].browser).sort(), [...sent].sort());
  assert.deepEqual(names.filter((name) => SETTINGS[name].browser && SETTINGS[name].secret), []);
});

test('the list itself is complete and holds no value', () => {
  for (const [name, { use, needed, secret, browser, setBy, unread, ...other }] of Object.entries(SETTINGS)) {
    assert.ok(use?.length > 5 && ['always', 'part', 'optional'].includes(needed), name);
    for (const mark of [secret, browser, unread]) assert.ok(mark === undefined || mark === true, name);
    assert.ok(setBy === undefined || setBy === 'host', name);
    assert.deepEqual(other, {}, name);
  }
});
