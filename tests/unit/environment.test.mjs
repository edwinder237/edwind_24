// Run with: node --test tests/unit/environment.test.mjs
// src/lib/environment.js is the list of every setting. This compares it with the code and with
// docs/keys.md, by name. No value is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
  // bundle_analyser.js: a tool to look at the build by hand; scripts/local/: runs the app on a computer, not a setting of it
  .filter((file) => file !== LIST && file !== 'bundle_analyser.js' && !file.startsWith('scripts/local/'));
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
  const sent = new Set([...names.filter((name) => name.startsWith('NEXT_PUBLIC_')), ...Object.keys(config('phase-production-server').env ?? {})]);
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

const { default: config } = await import('../../next.config.js');
const { PHASE_PRODUCTION_BUILD, PHASE_DEVELOPMENT_SERVER } = createRequire(import.meta.url)('next/constants');
const { forgetCheck } = createRequire(import.meta.url)('../../scripts/check-settings.js');
/**
 * A build as Next.js runs it: it loads its settings more than once. What it wrote about the settings, and why it
 * stopped
 */
function build(t, env, { dev = false, log = () => {} } = {}) {
  const real = process.env;
  const written = [];
  process.env = env;
  forgetCheck();
  t.mock.method(console, 'log', (text) => { log(); written.push(text); });
  try {
    for (let load = 0; load < 3; load += 1) config(dev ? PHASE_DEVELOPMENT_SERVER : PHASE_PRODUCTION_BUILD);
    return { written };
  } catch (error) {
    return { written, stopped: error.message };
  } finally {
    process.env = real;
    console.log.mock.restore();
  }
}

test('only a build on the host writes it, once', (t) => {
  for (const [host, dev, times] of [['production', false, 1], ['production', true, 0], ['preview', false, 0], [undefined, false, 0]]) {
    const { written, stopped } = build(t, { ...FULL, VERCEL_ENV: host }, { dev });
    assert.deepEqual([written.filter((text) => text.startsWith('Settings:')).length, stopped], [times, undefined], `${host} ${dev}`);
  }
});

test('a build on the host stops when the app can\'t work without a setting that is missing, and says which one', (t) => {
  const HOST = { ...FULL, VERCEL_ENV: 'production' };
  const always = names.filter((name) => SETTINGS[name].needed === 'always');
  for (const missing of [...always.map((name) => [name]), always]) {
    for (const empty of [undefined, '', ' ']) {
      const env = { ...HOST, ...Object.fromEntries(missing.map((name) => [name, empty])) };
      const { written, stopped } = build(t, env);
      assert.equal(stopped, `Settings: the build stops here. Set ${missing.join(', ')} on the host, then deploy again. What is live stays live`);
      assert.match(written[0], new RegExp(`MISSING, and the app needs it: ${missing.join(', ')}`));
      assert.doesNotMatch(stopped, /value-of/);
      // Nowhere else, and never on a developer's computer
      for (const [host, dev] of [['production', true], ['preview', false], [undefined, false]]) assert.equal(build(t, { ...env, VERCEL_ENV: host }, { dev }).stopped, undefined);
    }
  }
  // Without the others only a part of the app stops, or nothing: the build says so and goes on
  const others = names.filter((name) => SETTINGS[name].needed !== 'always' && name !== 'VERCEL_ENV');
  assert.equal(build(t, Object.fromEntries(Object.entries(HOST).filter(([name]) => !others.includes(name)))).stopped, undefined);
});

test('when the check itself fails, the build goes on', (t) => {
  let calls = 0;
  const { written, stopped } = build(t, { VERCEL_ENV: 'production' }, { log: () => { calls += 1; if (calls === 1) throw new Error('no log'); } });
  assert.deepEqual([written, stopped], [['Settings: could not be checked'], undefined]);
});

// Every value is made up and unlike any name, so a value that shows up anywhere is found
const VALUES = Object.fromEntries(names.map((name, i) => [name, `made-up-${i}-qZx7 with spaces, = and "quotes"`]));
const SHOWS_A_VALUE = /qZx7/;

test('the settings check prints names, never a value: in the build, in its stop and run on its own', (t) => {
  const always = names.filter((name) => SETTINGS[name].needed === 'always');
  const part = names.filter((name) => SETTINGS[name].needed === 'part');
  const HOST = { ...VALUES, VERCEL_ENV: 'production' };
  const cases = [
    HOST,
    { ...HOST, [always[0]]: '' },
    Object.fromEntries(Object.entries(HOST).filter(([name]) => !always.includes(name))),
    Object.fromEntries(Object.entries(HOST).filter(([name]) => !part.includes(name)))
  ];
  const { execFileSync } = createRequire(import.meta.url)('node:child_process');
  for (const env of cases) {
    const missing = names.filter((name) => SETTINGS[name].needed !== 'optional' && !env[name]);
    const { written, stopped } = build(t, env);
    const said = [...written, stopped ?? ''].join('\n');
    assert.doesNotMatch(said, SHOWS_A_VALUE);
    for (const name of missing) assert.match(said, new RegExp(`\\b${name}\\b`), `names ${name}`);
    let out;
    try {
      out = execFileSync(process.execPath, [`${ROOT}scripts/check-settings.js`], { env: { ...env, PATH: process.env.PATH }, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      out = `${error.stdout}${error.stderr}`;
      assert.equal(error.status, 1);
      assert.ok(missing.some((name) => always.includes(name)), 'stops only for a setting the app needs');
    }
    assert.doesNotMatch(out, SHOWS_A_VALUE);
    for (const name of missing) assert.match(out, new RegExp(`\\b${name}\\b`), `on its own, names ${name}`);
  }
});

test('the settings check is marked as done only once it has run, and passed', (t) => {
  const { checkSettingsOnTheHost } = createRequire(import.meta.url)('../../scripts/check-settings.js');
  const quiet = () => t.mock.method(console, 'log', () => {});
  quiet();
  try {
    forgetCheck();
    // Outside a build on the host it doesn't run, so it isn't done: the build on the host that follows still checks
    checkSettingsOnTheHost({ ...VALUES, VERCEL_ENV: 'preview' });
    checkSettingsOnTheHost({ ...VALUES });
    const stopsFor = { ...VALUES, VERCEL_ENV: 'production', DATABASE_URL: '' };
    assert.throws(() => checkSettingsOnTheHost(stopsFor), /Set DATABASE_URL/);
    // A stop doesn't count as done: every later load stops again
    assert.throws(() => checkSettingsOnTheHost(stopsFor), /Set DATABASE_URL/);
    assert.throws(() => checkSettingsOnTheHost(stopsFor), /Set DATABASE_URL/);
    // Passed once: done, and not run again
    checkSettingsOnTheHost({ ...VALUES, VERCEL_ENV: 'production' });
    const calls = console.log.mock.callCount();
    checkSettingsOnTheHost(stopsFor);
    assert.equal(console.log.mock.callCount(), calls);
  } finally {
    console.log.mock.restore();
    forgetCheck();
  }
});
