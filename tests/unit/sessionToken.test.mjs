// Run with: node --test tests/unit/sessionToken.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  verifySessionToken,
  resolveSessionSecret,
  normalizePermissions
} from '../../src/lib/auth/sessionToken.js';

// Made-up secrets, used by these tests only.
const DEDICATED = 'unit-test-cookie-password-0123456789';
const FALLBACK = 'unit-test-provider-key-abcdefghijklmnop';
const ENV = { WORKOS_COOKIE_PASSWORD: DEDICATED, WORKOS_API_KEY: FALLBACK };

const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
const NOW_SECONDS = Math.floor(NOW / 1000);
const at = (now) => ({ now, env: ENV });

const USER = 'user_01TESTUSER000000000000001';
const SESSION = 'session_01TESTSESSION0000000001';

/** Signs an arbitrary payload the way the app does, to test what verification makes of it. */
function signedToken(payload, secret = DEDICATED) {
  const key = Buffer.from(crypto.hkdfSync('sha256', secret, 'edbahn-session', 'session-token-v1', 32));
  const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', key).update(`v1.${payloadPart}`).digest('base64url');
  return `v1.${payloadPart}.${signature}`;
}

const validPayload = (overrides = {}) => ({
  uid: USER,
  sid: SESSION,
  perms: [],
  iat: NOW_SECONDS,
  exp: NOW_SECONDS + 3600,
  ...overrides
});

test('a token issued at sign-in verifies and names the same user', () => {
  const token = createSessionToken({ userId: USER, sessionId: SESSION, permissions: ['projects:read'] }, at(NOW));
  assert.deepEqual(verifySessionToken(token, at(NOW)), {
    userId: USER,
    sessionId: SESSION,
    mark: null,
    permissions: ['projects:read'],
    issuedAt: NOW_SECONDS,
    expiresAt: NOW_SECONDS + SESSION_MAX_AGE_SECONDS,
    followsUse: true
  });
});

test('the token format is stable, so sessions survive a deploy', () => {
  const token = createSessionToken({ userId: USER, sessionId: SESSION, permissions: [] }, at(NOW));
  const expected = signedToken({ uid: USER, sid: SESSION, iat: NOW_SECONDS, exp: NOW_SECONDS + SESSION_MAX_AGE_SECONDS, use: 1, perms: [] });
  assert.equal(token, expected);
});

test('a token names the role that its permissions came with, and where', () => {
  const role = 'project-manager';
  const organizationId = 'org_01TESTORG';
  const read = (identity) => { const { role: r, organizationId: o } = verifySessionToken(createSessionToken({ userId: USER, ...identity }, at(NOW)), at(NOW)); return [r, o]; };
  assert.deepEqual(read({ role, organizationId }), [role, organizationId]);
  assert.deepEqual(read({ role: null, organizationId: undefined }), [null, null], 'signed in without an organization');
  assert.deepEqual(read({ role: 'not a slug"', organizationId: {} }), [null, null]);
  assert.deepEqual(read({}), [undefined, undefined], 'as in a token from before');
  assert.equal(verifySessionToken(signedToken(validPayload({ role: 7, org: [] })), at(NOW)).role, null, 'and not taken for one from before');
});

test('a token lasts seven days and not a second longer', () => {
  const token = createSessionToken({ userId: USER }, at(NOW));
  assert.ok(verifySessionToken(token, at(NOW + (SESSION_MAX_AGE_SECONDS - 1) * 1000)));
  assert.equal(verifySessionToken(token, at(NOW + SESSION_MAX_AGE_SECONDS * 1000)), null);
});

test('a session without a provider session id is still valid', () => {
  const token = createSessionToken({ userId: USER, sessionId: null }, at(NOW));
  assert.equal(verifySessionToken(token, at(NOW)).sessionId, null);

  const odd = createSessionToken({ userId: USER, sessionId: 'not a session id' }, at(NOW));
  assert.equal(verifySessionToken(odd, at(NOW)).sessionId, null);
});

test('a changed payload is refused', () => {
  const token = createSessionToken({ userId: USER, sessionId: SESSION }, at(NOW));
  const [version, , signature] = token.split('.');
  const otherUser = Buffer.from(JSON.stringify(validPayload({ uid: 'user_01SOMEONEELSE00000000000' })), 'utf8').toString('base64url');
  assert.equal(verifySessionToken(`${version}.${otherUser}.${signature}`, at(NOW)), null);
});

test('a missing, shortened or made-up signature is refused', () => {
  const token = createSessionToken({ userId: USER }, at(NOW));
  const [version, payload, signature] = token.split('.');

  for (const forged of [
    `${version}.${payload}.`,
    `${version}.${payload}`,
    `${version}.${payload}.${signature.slice(0, -1)}`,
    `${version}.${payload}.${signature}A`,
    `${version}.${payload}.${'A'.repeat(signature.length)}`,
    `${version}.${payload}.${signature}.extra`
  ]) {
    assert.equal(verifySessionToken(forged, at(NOW)), null, `expected ${forged.slice(-12)} to be refused`);
  }
});

test('the signature is accepted in one spelling only', () => {
  const token = createSessionToken({ userId: USER }, at(NOW));
  const [version, payload, signature] = token.split('.');
  const bytes = Buffer.from(signature, 'base64url');

  // The same bytes written differently must not pass.
  for (const respelled of [`${signature}=`, bytes.toString('base64'), bytes.toString('hex'), ` ${signature}`, `${signature}\n`]) {
    if (respelled === signature) continue;
    assert.equal(verifySessionToken(`${version}.${payload}.${respelled}`, at(NOW)), null, JSON.stringify(respelled));
  }
  assert.ok(verifySessionToken(token, at(NOW)));
});

test('without a real clock reading nothing verifies and nothing is issued', () => {
  const old = createSessionToken({ userId: USER }, at(NOW - 30 * 24 * 3600 * 1000));
  const fresh = createSessionToken({ userId: USER }, at(NOW));

  for (const now of [NaN, 'abc', null, {}, Infinity, -Infinity, '1800014400000']) {
    assert.equal(verifySessionToken(old, { now, env: ENV }), null, `old token, now=${String(now)}`);
    assert.equal(verifySessionToken(fresh, { now, env: ENV }), null, `fresh token, now=${String(now)}`);
    assert.throws(() => createSessionToken({ userId: USER }, { now, env: ENV }), /valid time/);
  }
});

test('a token signed with another key is refused', () => {
  const foreign = signedToken(validPayload(), 'some-other-secret-that-is-long-enough-000');
  assert.equal(verifySessionToken(foreign, at(NOW)), null);
});

test('values that are not tokens are refused', () => {
  for (const value of [undefined, null, '', 'user_01TESTUSER000000000000001', 'a.b.c', 'v2.x.y', 42, {}, [], 'v1..', `v1.${'x'.repeat(5000)}.y`]) {
    assert.equal(verifySessionToken(value, at(NOW)), null, `expected ${JSON.stringify(value)?.slice(0, 30)} to be refused`);
  }
});

test('a correctly signed token is still refused when its contents are not acceptable', () => {
  const cases = {
    'expired': validPayload({ iat: NOW_SECONDS - 7200, exp: NOW_SECONDS - 1 }),
    'expires this very second': validPayload({ exp: NOW_SECONDS }),
    'issued in the future': validPayload({ iat: NOW_SECONDS + 3600, exp: NOW_SECONDS + 7200 }),
    'lifetime longer than allowed': validPayload({ exp: NOW_SECONDS + SESSION_MAX_AGE_SECONDS + 1 }),
    'expiry before issue': validPayload({ iat: NOW_SECONDS + 10, exp: NOW_SECONDS + 5 }),
    'no user id': validPayload({ uid: undefined }),
    'user id with odd characters': validPayload({ uid: 'user; workos_user_id=x' }),
    'user id of the wrong type': validPayload({ uid: 12345 }),
    'session id with odd characters': validPayload({ sid: 'a b' }),
    'permissions not a list': validPayload({ perms: 'projects:read' }),
    'a permission that is not a name': validPayload({ perms: ['ok', { admin: true }] }),
    'times given as text': validPayload({ iat: '0', exp: 'never' }),
    'times with fractions': validPayload({ iat: NOW_SECONDS + 0.5, exp: NOW_SECONDS + 3600.5 }),
    'an expiry that is not finite': validPayload({ exp: 1e400 }),
    'payload is a list': [USER],
    'payload is a string': 'user'
  };

  for (const [label, payload] of Object.entries(cases)) {
    assert.equal(verifySessionToken(signedToken(payload), at(NOW)), null, label);
  }

  // The same helper produces an accepted token when the contents are fine.
  assert.equal(verifySessionToken(signedToken(validPayload()), at(NOW)).userId, USER);
});

test('a small clock difference between servers is tolerated', () => {
  const token = createSessionToken({ userId: USER }, at(NOW));
  assert.ok(verifySessionToken(token, at(NOW - 60 * 1000)));
  assert.equal(verifySessionToken(token, at(NOW - 10 * 60 * 1000)), null);
});

test('a session cannot be issued without a valid user id', () => {
  for (const userId of [undefined, null, '', 'has space', 'semi;colon', 'x'.repeat(200), 7]) {
    assert.throws(() => createSessionToken({ userId }, at(NOW)), /valid user id/);
  }
});

test('the dedicated secret is used when it is long enough, the fallback otherwise', () => {
  assert.deepEqual(resolveSessionSecret(ENV), { secret: DEDICATED, source: 'WORKOS_COOKIE_PASSWORD' });
  assert.deepEqual(resolveSessionSecret({ WORKOS_COOKIE_PASSWORD: 'too-short', WORKOS_API_KEY: FALLBACK }), {
    secret: FALLBACK,
    source: 'WORKOS_API_KEY'
  });
  assert.deepEqual(resolveSessionSecret({ WORKOS_API_KEY: FALLBACK }), { secret: FALLBACK, source: 'WORKOS_API_KEY' });
  assert.equal(resolveSessionSecret({}), null);
  assert.equal(resolveSessionSecret({ WORKOS_COOKIE_PASSWORD: 'short', WORKOS_API_KEY: 'short' }), null);
});

test('a token made under one secret does not verify under another', () => {
  const fallbackEnv = { WORKOS_API_KEY: FALLBACK };
  const token = createSessionToken({ userId: USER }, { now: NOW, env: fallbackEnv });

  assert.ok(verifySessionToken(token, { now: NOW, env: fallbackEnv }));
  assert.equal(verifySessionToken(token, at(NOW)), null);

  // The key is derived for this one job: the secret itself is not the key.
  const payloadPart = token.split('.')[1];
  const naive = crypto.createHmac('sha256', FALLBACK).update(`v1.${payloadPart}`).digest('base64url');
  assert.equal(verifySessionToken(`v1.${payloadPart}.${naive}`, { now: NOW, env: fallbackEnv }), null);
});

test('with no secret configured nothing is issued and nothing verifies', () => {
  assert.throws(() => createSessionToken({ userId: USER }, { now: NOW, env: {} }), /not configured/);
  const token = createSessionToken({ userId: USER }, at(NOW));
  assert.equal(verifySessionToken(token, { now: NOW, env: {} }), null);
});

test('permissions are cleaned before they go into a session', () => {
  assert.deepEqual(normalizePermissions(['projects:read', 'projects:read', 'a b', 5, null, 'courses.*']), ['projects:read', 'courses.*']);
  assert.deepEqual(normalizePermissions('projects:read'), []);
  assert.deepEqual(normalizePermissions(undefined), []);
});

test('a permission list too large for a cookie is left out, and sign-in still works', () => {
  const many = Array.from({ length: 200 }, (_, i) => `area-${i}:permission-with-a-fairly-long-name-${i}`);
  const originalWarn = console.warn;
  console.warn = () => {};
  let token;
  try {
    token = createSessionToken({ userId: USER, sessionId: SESSION, permissions: many }, at(NOW));
  } finally {
    console.warn = originalWarn;
  }

  assert.ok(token.length < 3800);
  const verified = verifySessionToken(token, at(NOW));
  assert.equal(verified.userId, USER);
  assert.deepEqual(verified.permissions, []);
});
