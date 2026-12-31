// Run with: node --test tests/unit/sessionKeys.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  SESSION_SECRET_ENV,
  LOCAL_FALLBACK_ENV,
  MIN_SECRET_LENGTH,
  resolveSessionSecret,
  getSessionKeys,
  countKeyDerivations
} from '../../src/lib/auth/sessionKeys.js';
import { createSessionToken, verifySessionToken } from '../../src/lib/auth/sessionToken.js';
import { encrypt, decrypt } from '../../src/lib/crypto/index.js';
import { SETTINGS } from '../../src/lib/environment.js';

// Made-up secrets, used by these tests only.
const SECRET = 'made up for this test, '.repeat(2);
const OTHER_SECRET = 'another one, also made up, '.repeat(2);
const LOCAL_SECRET = 'made up for local work, '.repeat(2);

const ENV = { [SESSION_SECRET_ENV]: SECRET };
/** Every setting of the app has a value, except the ones the keys can come from */
const ALL_OTHERS = Object.fromEntries(Object.keys(SETTINGS).filter((name) => ![SESSION_SECRET_ENV, LOCAL_FALLBACK_ENV].includes(name)).map((name) => [name, OTHER_SECRET]));
const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
const USER = 'user_01SESSIONKEYS0000000000001';

// Stops console noise from the encryption helper's error path while a test expects a failure.
function quietly(run) {
  const original = console.error;
  console.error = () => {};
  try {
    return run();
  } finally {
    console.error = original;
  }
}

// ------------------------------------------------------------ which secret

test('the keys come from SESSION_SECRET', () => {
  assert.equal(SESSION_SECRET_ENV, 'SESSION_SECRET');
  assert.deepEqual(resolveSessionSecret(ENV), { secret: SECRET, source: 'SESSION_SECRET' });
  assert.deepEqual(resolveSessionSecret({ ...ENV, NODE_ENV: 'production' }), { secret: SECRET, source: 'SESSION_SECRET' });
  // It goes first wherever both are present.
  assert.deepEqual(resolveSessionSecret({ ...ENV, [LOCAL_FALLBACK_ENV]: LOCAL_SECRET }), { secret: SECRET, source: 'SESSION_SECRET' });
});

test('a secret shorter than 32 characters is not a secret', () => {
  assert.equal(MIN_SECRET_LENGTH, 32);
  for (const value of ['', 'short', 'x'.repeat(31), undefined, null, 42, ['x'.repeat(40)], { length: 40 }]) {
    assert.equal(resolveSessionSecret({ [SESSION_SECRET_ENV]: value, NODE_ENV: 'production' }), null, `not a secret: ${String(value).slice(0, 12)}`);
    assert.equal(getSessionKeys({ [SESSION_SECRET_ENV]: value, NODE_ENV: 'production' }), null);
  }
  assert.ok(getSessionKeys({ [SESSION_SECRET_ENV]: 'x'.repeat(32), NODE_ENV: 'production' }));
});

test('no other setting of the app feeds the keys, in any environment', () => {
  assert.ok(Object.keys(ALL_OTHERS).length > 40);
  for (const NODE_ENV of ['production', 'development', 'test', undefined]) {
    const env = { ...ALL_OTHERS, NODE_ENV };
    assert.equal(resolveSessionSecret(env), null, `NODE_ENV=${NODE_ENV}`);
    assert.equal(getSessionKeys(env), null);
  }
});

test('in production only SESSION_SECRET counts; WORKOS_COOKIE_PASSWORD is accepted for local work only', () => {
  const localOnly = { [LOCAL_FALLBACK_ENV]: LOCAL_SECRET };

  assert.equal(resolveSessionSecret({ ...localOnly, NODE_ENV: 'production' }), null);
  assert.equal(getSessionKeys({ ...localOnly, NODE_ENV: 'production' }), null);

  for (const NODE_ENV of ['development', 'test', undefined]) {
    assert.deepEqual(resolveSessionSecret({ ...localOnly, NODE_ENV }), { secret: LOCAL_SECRET, source: 'WORKOS_COOKIE_PASSWORD' });
  }
  // Too short there as well means none.
  assert.equal(resolveSessionSecret({ [LOCAL_FALLBACK_ENV]: 'short', NODE_ENV: 'development' }), null);
});

// ------------------------------------------------------------ one key per job

test('each job has its own key, 32 bytes, made from the secret under its own label', () => {
  const keys = getSessionKeys(ENV);

  assert.deepEqual(Object.keys(keys).sort(), ['organisationCookie', 'sessionToken']);
  assert.equal(keys.sessionToken.length, 32);
  assert.equal(keys.organisationCookie.length, 32);
  assert.notDeepEqual(keys.sessionToken, keys.organisationCookie);

  // The secret itself is never a key.
  const secretBytes = Buffer.from(SECRET, 'utf8');
  assert.ok(!keys.sessionToken.equals(secretBytes.subarray(0, 32)));
  assert.ok(!keys.organisationCookie.equals(secretBytes.subarray(0, 32)));

  const expected = (label) => Buffer.from(crypto.hkdfSync('sha256', SECRET, 'edbahn-session', label, 32));
  assert.deepEqual(keys.sessionToken, expected('session-token-v1'));
  assert.deepEqual(keys.organisationCookie, expected('organisation-cookie-v1'));

  // The set of keys cannot be swapped or added to from outside.
  assert.throws(() => {
    'use strict';
    keys.sessionToken = Buffer.alloc(32);
  });
});

test('another secret gives other keys', () => {
  const first = getSessionKeys(ENV);
  const firstSigning = Buffer.from(first.sessionToken);
  const firstCookie = Buffer.from(first.organisationCookie);

  const second = getSessionKeys({ [SESSION_SECRET_ENV]: OTHER_SECRET });
  assert.notDeepEqual(second.sessionToken, firstSigning);
  assert.notDeepEqual(second.organisationCookie, firstCookie);
});

test('a key made for one job does not do the other job', () => {
  const keys = getSessionKeys(ENV);
  const token = createSessionToken({ userId: USER }, { now: NOW, env: ENV });
  const [version, payloadPart] = token.split('.');

  // A token signed with the organisation-cookie key does not verify.
  const wrongKeySignature = crypto.createHmac('sha256', keys.organisationCookie).update(`${version}.${payloadPart}`).digest('base64url');
  assert.equal(verifySessionToken(`${version}.${payloadPart}.${wrongKeySignature}`, { now: NOW, env: ENV }), null);

  // A cookie encrypted with the signing key does not decrypt.
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', keys.sessionToken, iv);
  const body = cipher.update(JSON.stringify({ organizationId: 'org-1' }), 'utf8', 'base64') + cipher.final('base64');
  const otherJob = Buffer.from([iv.toString('base64'), cipher.getAuthTag().toString('base64'), body].join(':')).toString('base64');
  assert.throws(() => quietly(() => decrypt(otherJob, { env: ENV })), /Failed to decrypt/);
});

// ------------------------------------------------------------ derived once

test('the keys are made once and reused, however many requests use them', () => {
  getSessionKeys(ENV);
  const before = countKeyDerivations();

  const first = getSessionKeys(ENV);
  for (let request = 0; request < 500; request += 1) {
    const token = createSessionToken({ userId: USER }, { now: NOW, env: ENV });
    assert.ok(verifySessionToken(token, { now: NOW, env: ENV }));
    assert.deepEqual(decrypt(encrypt({ organizationId: `org-${request}` }, { env: ENV }), { env: ENV }), { organizationId: `org-${request}` });
    assert.equal(getSessionKeys(ENV), first, 'the very same keys');
  }

  assert.equal(countKeyDerivations(), before, 'nothing was derived again');
});

test('using the keys does not run a slow key derivation', () => {
  const original = { scryptSync: crypto.scryptSync, pbkdf2Sync: crypto.pbkdf2Sync, hkdfSync: crypto.hkdfSync };
  getSessionKeys(ENV); // made before the watch starts

  const called = [];
  crypto.scryptSync = (...args) => (called.push('scryptSync'), original.scryptSync(...args));
  crypto.pbkdf2Sync = (...args) => (called.push('pbkdf2Sync'), original.pbkdf2Sync(...args));
  crypto.hkdfSync = (...args) => (called.push('hkdfSync'), original.hkdfSync(...args));
  try {
    for (let request = 0; request < 50; request += 1) {
      verifySessionToken(createSessionToken({ userId: USER }, { now: NOW, env: ENV }), { now: NOW, env: ENV });
      decrypt(encrypt({ organizationId: 'org-1' }, { env: ENV }), { env: ENV });
    }
  } finally {
    Object.assign(crypto, original);
  }

  assert.deepEqual(called, []);
});

// ------------------------------------------------------------ organisation cookie

test('the organisation cookie is encrypted with its own key and reads back', () => {
  const data = { organizationId: 'org-1', workosOrgId: 'org_01TEST', title: 'An organisation', setAt: '2027-01-15T12:00:00.000Z' };
  const first = encrypt(data, { env: ENV });
  const second = encrypt(data, { env: ENV });

  assert.notEqual(first, second, 'a new random start each time');
  assert.ok(!first.includes('org-1') && !Buffer.from(first, 'base64').toString('utf8').includes('org-1'));
  assert.deepEqual(decrypt(first, { env: ENV }), data);
  assert.deepEqual(decrypt(second, { env: ENV }), data);
});

test('an organisation cookie that was changed, cut short or made under another secret does not read back', () => {
  const value = encrypt({ organizationId: 'org-1' }, { env: ENV });
  const [iv, tag, body] = Buffer.from(value, 'base64').toString('utf8').split(':');
  const pack = (parts) => Buffer.from(parts.join(':')).toString('base64');

  const flipped = Buffer.from(body, 'base64');
  flipped[0] ^= 1;
  const shortTag = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64');

  const bad = [
    pack([iv, tag, flipped.toString('base64')]), // changed
    pack([iv, shortTag, body]), // a tag of another length
    pack([iv, Buffer.alloc(16).toString('base64'), body]), // another tag
    pack([Buffer.alloc(16).toString('base64'), tag, body]), // another start value
    pack([iv, tag]), // a part missing
    '',
    'not-base64-at-all',
    encrypt({ organizationId: 'org-1' }, { env: { [SESSION_SECRET_ENV]: OTHER_SECRET } }) // made under another secret
  ];

  for (const candidate of bad) {
    assert.throws(() => quietly(() => decrypt(candidate, { env: ENV })), /Failed to decrypt/, candidate.slice(0, 24));
  }

});

test('with no secret set, nothing is encrypted and nothing reads back', () => {
  const value = encrypt({ organizationId: 'org-1' }, { env: ENV });

  for (const env of [{}, ALL_OTHERS, { ...ALL_OTHERS, NODE_ENV: 'production', [LOCAL_FALLBACK_ENV]: LOCAL_SECRET }]) {
    assert.throws(() => quietly(() => encrypt({ organizationId: 'org-1' }, { env })), /Failed to encrypt/);
    assert.throws(() => quietly(() => decrypt(value, { env })), /Failed to decrypt/);
    assert.throws(() => createSessionToken({ userId: USER }, { now: NOW, env }), /not configured/);
  }
});

// ------------------------------------------------------------ what the log says

const LOG_CASES = [
  ['production, not set', { NODE_ENV: 'production' }, /^error \[session\] SESSION_SECRET is missing or shorter than 32 characters; nobody can sign in\.$/],
  ['production, only the setting for local work', { NODE_ENV: 'production', WORKOS_COOKIE_PASSWORD: LOCAL_SECRET }, /^error \[session\] SESSION_SECRET is missing or shorter than 32 characters; nobody can sign in\.$/],
  ['production, set', { NODE_ENV: 'production', SESSION_SECRET: SECRET }, /^info \[session\] Keys derived from SESSION_SECRET\.$/],
  ['local work, only the setting for it', { NODE_ENV: 'development', WORKOS_COOKIE_PASSWORD: LOCAL_SECRET }, /^warn \[session\] SESSION_SECRET is not set; keys derived from WORKOS_COOKIE_PASSWORD \(accepted outside production only\)\.$/],
  ['local work, neither', { NODE_ENV: 'development' }, /^error \[session\] SESSION_SECRET is missing or shorter than 32 characters; nobody can sign in\.$/],
];
for (const [what, env, expected] of LOG_CASES) {
  test(`the log names the setting, once and without a value: ${what}`, () => {
    // A process of its own: it is said once per process, about the real environment
    const code = `for (const level of ['info', 'warn', 'error']) console[level] = (line) => { if (line.startsWith('[')) process.stdout.write(level + ' ' + line + '\\n'); };
      const { getSessionKeys } = await import(${JSON.stringify(new URL('../../src/lib/auth/sessionKeys.js', import.meta.url).href)});
      for (let i = 0; i < 3; i += 1) getSessionKeys();`;
    const said = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' }).trim();
    assert.match(said, expected);
    assert.ok(!said.includes('made up'));
  });
}
