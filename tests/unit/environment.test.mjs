// Run with: node --test tests/unit/environment.test.mjs
// src/lib/environment.js is the list of every setting. This compares it with the code and with
// docs/keys.md, by name. No value is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';

register('../helpers/routeLoader.mjs', import.meta.url);
const { SETTINGS, describeSettings, missingSettings } = await import('../../src/lib/environment.js');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(`${ROOT}${file}`, 'utf8');
const LIST = 'src/lib/environment.js';

// Read by the code, not listed in docs/keys.md. A name can leave this list once it is there.
const NOT_IN_KEYS_FILE = ['CLOUDFLARE_ACCOUNT_ID', 'ENCRYPTION_SECRET', 'NEON_ORG_ID', 'R2_REGION', 'REACT_APP_VERSION',
  'RESEND_FREE_LIMIT', 'WORKOS_AUDIT_LOGS', 'WORKOS_CUSTOM_DOMAIN'];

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

const files = globSync(['src/**/*.{js,jsx,mjs,cjs,ts,tsx}', 'scripts/**/*.{js,mjs,cjs}', 'prisma/**/*.{js,prisma}', '*.{js,mjs,cjs}'], { cwd: ROOT })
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
    // Nobody has to set these, so a build never says that one is missing
    if (setBy || unread) assert.equal(needed, 'optional', name);
    assert.deepEqual(other, {}, name);
  }
});

const FULL = Object.fromEntries(names.map((name) => [name, `value-of-${name}`]));
test('what is missing is told by name: what the app needs, and what a part of it needs', () => {
  assert.deepEqual(missingSettings(FULL), { always: [], part: [] });
  const without = (...gone) => missingSettings(Object.fromEntries(Object.entries(FULL).filter(([name]) => !gone.includes(name))));
  assert.deepEqual(without('DATABASE_URL', 'RESEND_API_KEY'), { always: ['DATABASE_URL'], part: ['RESEND_API_KEY'] });
  assert.deepEqual(missingSettings({ ...FULL, DATABASE_URL: '', WORKOS_API_KEY: ' ' }).always, ['DATABASE_URL', 'WORKOS_API_KEY']);
  // Optional, set by the host, or read by nobody
  assert.deepEqual(without('ENCRYPTION_SECRET', 'NODE_ENV', 'RESEND_SUPPORT_EMAIL'), { always: [], part: [] });
  assert.deepEqual(missingSettings({}).always, ['DATABASE_URL', 'NEXT_PUBLIC_APP_URL', 'WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'NEXT_PUBLIC_WORKOS_REDIRECT_URI', 'STRIPE_SECRET_KEY']);
});

test('the text for the build log has names in it, never a value', () => {
  assert.equal(describeSettings(FULL), 'Settings: everything the app needs is there');
  const { DATABASE_URL, WORKOS_API_KEY, RESEND_API_KEY, ...rest } = FULL;
  const text = describeSettings(rest);
  assert.equal(text, 'Settings: MISSING, and the app needs it: DATABASE_URL, WORKOS_API_KEY\nSettings: RESEND_API_KEY is missing. Without it this stops: Every email the app sends');
  assert.doesNotMatch(text, /value-of/);
});

test('only a build on the host writes it, once, and the build goes on when that fails', async (t) => {
  const { default: config } = await import('../../next.config.js');
  const { VERCEL_ENV } = process.env;
  t.after(() => { if (VERCEL_ENV === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = VERCEL_ENV; });
  const written = [];
  const log = t.mock.method(console, 'log', (text) => written.push(text));
  /** The three parts of a build, as Next.js asks for them */
  const build = (dev = false) => {
    written.length = 0;
    for (const nextRuntime of ['nodejs', 'edge', undefined]) {
      const parts = { plugins: [], resolve: {} };
      assert.equal(config.webpack(parts, { isServer: Boolean(nextRuntime), nextRuntime, dev, webpack: { IgnorePlugin: class {} } }), parts);
    }
    return written.filter((text) => text.startsWith('Settings:')).length;
  };
  for (const [host, dev, times] of [['production', false, 1], ['production', true, 0], ['preview', false, 0], [undefined, false, 0]]) {
    if (host) process.env.VERCEL_ENV = host; else delete process.env.VERCEL_ENV;
    assert.equal(build(dev), times, `${host} ${dev}`);
  }
  process.env.VERCEL_ENV = 'production';
  let calls = 0;
  log.mock.mockImplementation((text) => { calls += 1; if (calls === 1) throw new Error('no log'); written.push(text); });
  build();
  assert.deepEqual(written, ['Settings: could not be checked']);
});
