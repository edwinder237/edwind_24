// Run with: node --test tests/unit/sessionKeys.test.mjs
// The app's own keys: one for each job, from SESSION_SECRET, and without it the ones from before it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { hasSessionSecret, keyFor, MIN_SECRET_LENGTH } from '../../src/lib/auth/sessionKeys.js';
import { createSessionToken, createUseToken, verifySessionToken, verifyUseToken } from '../../src/lib/auth/sessionToken.js';
import { decrypt, encrypt } from '../../src/lib/crypto/index.js';
import { keyedFingerprint } from '../../src/lib/signup/keyedFingerprint.js';
import { passCookie } from '../../src/lib/signup/signupPass.js';
import { SETTINGS } from '../../src/lib/environment.js';

// Made-up secrets, used by these tests only
const SECRET = 'made up for this test, '.repeat(2).trim();
const OTHER = 'another one, also made up, '.repeat(2);
const EARLIER = { WORKOS_COOKIE_PASSWORD: 'made up, a cookie password. '.repeat(2), WORKOS_API_KEY: 'made up, a key of the service. '.repeat(2), ENCRYPTION_SECRET: 'made up, for encryption' };
const JOBS = ['session', 'lastUse', 'organization', 'signup', 'arrival', 'code', 'limits'];
const now = Date.UTC(2027, 0, 15, 12);
const USER = 'user_01SESSIONKEYS0000000000001';
const hex = (job, env) => keyFor(job, env)?.toString('hex') ?? null;
const all = (env) => JOBS.map((job) => hex(job, env));
const derived = (secret, salt, label) => Buffer.from(crypto.hkdfSync('sha256', secret, salt, label, 32)).toString('hex');

/** As on a server: with these settings and no others of the keys */
async function inEnvironment(settings, act) {
  const names = ['SESSION_SECRET', 'NODE_ENV', ...Object.keys(EARLIER)];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const put = (values) => names.forEach((name) => { if (values[name] === undefined) delete process.env[name]; else process.env[name] = values[name]; });
  const { error, info, warn } = console;
  Object.assign(console, { error() {}, info() {}, warn() {} });
  put(settings);
  try { return await act(); } finally { put(before); Object.assign(console, { error, info, warn }); }
}

test('each job has a key of its own, made from the setting and nothing else', () => {
  const keys = all({ SESSION_SECRET: SECRET });
  assert.equal(new Set(keys).size, JOBS.length);
  for (const key of keys) assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(keys[0], derived(SECRET, 'edbahn-session', 'session-token-v1'));
  assert.deepEqual(all({ SESSION_SECRET: SECRET, ...EARLIER, NODE_ENV: 'production' }), keys, 'whatever else is set');
  assert.ok(all({ SESSION_SECRET: OTHER }).every((key) => !keys.includes(key)), 'another one gives others');
  assert.deepEqual(all({ SESSION_SECRET: ` ${SECRET}\n` }), keys, 'a line end that came along doesn\'t count');
  assert.throws(() => keyFor('something else', { SESSION_SECRET: SECRET }), /no key for this/);
  assert.throws(() => keyFor('toString', { SESSION_SECRET: SECRET }), /no key for this/);
});

test('without the setting, or with one that is too short, the keys are the ones of before', () => {
  const { WORKOS_COOKIE_PASSWORD: cookiePassword, WORKOS_API_KEY: serviceKey, ENCRYPTION_SECRET: encryption } = EARLIER;
  const before = (signing, encrypting) => {
    const cookies = crypto.scryptSync(encrypting, 'edwind-salt', 32).toString('hex');
    const session = derived(signing, 'edbahn-session', 'session-token-v1');
    return [session, session, cookies, cookies, cookies, derived(signing, 'edbahn-signup', 'code-v1'), derived(signing, 'edbahn-signup', 'limits-v1')];
  };
  for (const SESSION_SECRET of [undefined, '', '   ', 'short', 'x'.repeat(MIN_SECRET_LENGTH - 1), `${'x'.repeat(MIN_SECRET_LENGTH - 1)}\n  `, 42]) {
    assert.equal(hasSessionSecret({ SESSION_SECRET }), false);
    assert.deepEqual(all({ ...EARLIER, SESSION_SECRET }), before(cookiePassword, encryption));
  }
  assert.equal(hasSessionSecret({ SESSION_SECRET: 'x'.repeat(MIN_SECRET_LENGTH) }), true);
  assert.deepEqual(all({ WORKOS_API_KEY: serviceKey }), before(serviceKey, serviceKey));
  assert.deepEqual(all({ WORKOS_API_KEY: serviceKey, WORKOS_COOKIE_PASSWORD: 'short' }), before(serviceKey, serviceKey));
  // Also when somebody takes one of the earlier values for it: the one key that is shared there isn't here
  const taken = all({ SESSION_SECRET: cookiePassword.trim(), WORKOS_COOKIE_PASSWORD: cookiePassword.trim() });
  assert.equal(all({ WORKOS_COOKIE_PASSWORD: cookiePassword.trim(), WORKOS_API_KEY: serviceKey })[1], taken[0]);
  assert.deepEqual(all({ SESSION_SECRET: cookiePassword.trim() }), taken);
  assert.equal(new Set(taken).size, JOBS.length);
  assert.deepEqual(all({ ...EARLIER, SESSION_SECRET: encryption.repeat(2) }).filter((key) => before(cookiePassword, encryption).includes(key)), [], 'and none of them is left with it');
});

test('with no setting at all there is no key: nothing is issued and nothing counts', async () => {
  const others = Object.fromEntries(Object.keys(SETTINGS).filter((name) => !['SESSION_SECRET', ...Object.keys(EARLIER)].includes(name)).map((name) => [name, OTHER]));
  assert.ok(Object.keys(others).length > 30);
  assert.deepEqual(all(others), JOBS.map(() => null), 'no other setting of the app is taken');
  const made = await inEnvironment({ SESSION_SECRET: SECRET }, () => [createSessionToken({ userId: USER }, { now }), encrypt({ organizationId: 'o' })]);
  await inEnvironment({}, () => {
    assert.equal(verifySessionToken(made[0], { now }), null);
    assert.throws(() => decrypt(made[1]), /Failed to decrypt/);
    assert.throws(() => createSessionToken({ userId: USER }, { now }), /not configured/);
    assert.throws(() => encrypt({}), /Failed to encrypt/);
    assert.throws(() => keyedFingerprint('code', 'x'), { code: 'NO_KEY' });
  });
});

test('what was made for one job is of no use for another', () => inEnvironment({ SESSION_SECRET: SECRET }, () => {
  const kinds = ['organization', 'signup', 'arrival'];
  for (const one of kinds) for (const other of kinds) {
    const value = encrypt({ for: one }, one);
    if (one === other) assert.deepEqual(decrypt(value, other), { for: one });
    else assert.throws(() => decrypt(value, other), /Failed to decrypt/, `${one} as ${other}`);
  }
  assert.notEqual(keyedFingerprint('code', 'x'), keyedFingerprint('limits', 'x'));
  const session = verifySessionToken(createSessionToken({ userId: USER, sessionId: 's-1' }, { now }), { now });
  const use = createUseToken(session, { now });
  assert.equal(verifyUseToken(use, session, { now }), now / 1000);
  const [version, seconds] = use.split('.');
  const text = crypto.createHmac('sha256', keyFor('session')).update(`${version}.${seconds}`).digest('base64url');
  assert.equal(verifyUseToken(`${version}.${seconds}.${text}`, session, { now }), null);
}));

test('a sign-in or a cookie from before the change, or from after it on the other side, doesn\'t count and breaks nothing', async () => {
  const make = () => [createSessionToken({ userId: USER }, { now }), encrypt({ organizationId: 'o' }), passCookie('signup').write({ a: 1 }, 60).split(';')[0], keyedFingerprint('code', 'x')];
  const settings = [EARLIER, { ...EARLIER, SESSION_SECRET: SECRET }, { ...EARLIER, SESSION_SECRET: OTHER }];
  for (const from of settings) for (const to of settings) {
    const [session, organization, pass, code] = await inEnvironment(from, make);
    await inEnvironment(to, () => {
      const isSame = from === to;
      assert.equal(verifySessionToken(session, { now })?.userId ?? null, isSame ? USER : null);
      if (isSame) assert.deepEqual(decrypt(organization), { organizationId: 'o' }); else assert.throws(() => decrypt(organization), /Failed to decrypt/);
      assert.equal(passCookie('signup').read({ headers: { cookie: pass } })?.a ?? null, isSame ? 1 : null);
      assert.equal(keyedFingerprint('code', 'x') === code, isSame);
    });
  }
});

test('a key is made once and then kept', () => {
  for (const env of [{ SESSION_SECRET: SECRET }, EARLIER]) {
    const first = JOBS.map((job) => keyFor(job, env));
    const { scryptSync, hkdfSync } = crypto;
    let made = 0;
    Object.assign(crypto, { scryptSync: (...args) => { made += 1; return scryptSync(...args); }, hkdfSync: (...args) => { made += 1; return hkdfSync(...args); } });
    try {
      for (let request = 0; request < 50; request += 1) JOBS.forEach((job, i) => assert.equal(keyFor(job, { ...env }), first[i]));
    } finally { Object.assign(crypto, { scryptSync, hkdfSync }); }
    assert.equal(made, 0);
  }
});

for (const [what, env, expected] of [
  ['set', { SESSION_SECRET: SECRET, ...EARLIER }, 'info [session] Keys made from SESSION_SECRET.'],
  ['missing', EARLIER, 'warn [session] SESSION_SECRET is missing: the app goes on with the keys from before it.'],
  ['too short', { ...EARLIER, SESSION_SECRET: 'made up' }, 'warn [session] SESSION_SECRET is shorter than 32 characters: the app goes on with the keys from before it.'],
  ['nothing at all', {}, 'error [session] SESSION_SECRET is missing, and so are the settings from before it: nobody can sign in.'],
]) {
  test(`the log says once which keys are in use, by name only: ${what}`, () => {
    // A process of its own: it is said once for each server that starts
    const code = `for (const level of ['info', 'warn', 'error', 'log']) console[level] = (...line) => process.stdout.write(level + ' ' + line.join(' ') + '\\n');
      const { keyFor } = await import(${JSON.stringify(new URL('../../src/lib/auth/sessionKeys.js', import.meta.url).href)});
      for (let i = 0; i < 3; i += 1) for (const job of ${JSON.stringify(JOBS)}) keyFor(job);`;
    assert.equal(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), expected);
  });
}

test('keys are made, and the settings for them read, in one place only', () => {
  const KEYS = 'src/lib/auth/sessionKeys.js';
  const files = globSync('src/**/*.{js,jsx,mjs,ts,tsx}');
  assert.ok(files.length > 500 && files.includes(KEYS));
  const rest = (...but) => files.filter((file) => ![KEYS, ...but].includes(file)).map((file) => [file, readFileSync(file, 'utf8')]);
  const withIt = (pattern, ...but) => rest(...but).filter(([, text]) => pattern.test(text)).map(([file]) => file);
  assert.deepEqual(withIt(/\b(scrypt|pbkdf2|hkdf)(Sync)?\s*\(/), []);
  assert.deepEqual(withIt(/env\s*(\?\.|\.|\[['"])\s*(SESSION_SECRET|WORKOS_COOKIE_PASSWORD|ENCRYPTION_SECRET)/), []);
  assert.deepEqual(withIt(/edbahn_session|edbahn_last_use/, 'src/lib/auth/sessionIdentity.js'), []);
});
