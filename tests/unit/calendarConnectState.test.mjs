// Run with: node --test tests/unit/calendarConnectState.test.mjs
// Calendar connect state: a connection is saved only in the browser that
// started it, the return path stays on this site, and the cookie is HttpOnly,
// SameSite=Lax and short-lived.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONNECT_MAX_AGE_SECONDS,
  DEFAULT_RETURN_PATH,
  connectCookieName,
  createConnectNonce,
  buildConnectCookie,
  buildClearConnectCookie,
  readConnectCookie,
  connectReturnMatches,
  startConnect,
  verifyConnectReturn,
  withQuery,
  appendCookie,
} from '../../src/lib/calendar/connectState.js';

const PROD = { NODE_ENV: 'production' };
const DEV = { NODE_ENV: 'development' };

// Reversible stand-in for the app's encryption
const encrypt = (text) => Buffer.from(text, 'utf8').toString('base64url');
const decrypt = (text) => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('bad');
  return Buffer.from(text, 'base64url').toString('utf8');
};

// The Cookie header a browser would send back for a Set-Cookie value
const cookieHeaderFrom = (setCookie) => setCookie.split(';')[0];

test('the cookie is HttpOnly, SameSite=Lax, short-lived, and __Host- and Secure in production', () => {
  const nonce = createConnectNonce();
  const prod = buildConnectCookie('google', nonce, { env: PROD });
  assert.match(prod, /^__Host-edbahn_calendar_connect_google=/);
  assert.match(prod, /; HttpOnly/);
  assert.match(prod, /; SameSite=Lax/);
  assert.match(prod, /; Secure/);
  assert.match(prod, /; Path=\//);
  assert.match(prod, new RegExp(`; Max-Age=${CONNECT_MAX_AGE_SECONDS}`));
  assert.ok(CONNECT_MAX_AGE_SECONDS <= 15 * 60);

  const dev = buildConnectCookie('microsoft', nonce, { env: DEV });
  assert.match(dev, /^edbahn_calendar_connect_microsoft=/);
  assert.doesNotMatch(dev, /Secure/);

  assert.match(buildClearConnectCookie('google', { env: PROD }), /^__Host-edbahn_calendar_connect_google=; .*Max-Age=0/);
  assert.notEqual(connectCookieName('google', PROD), connectCookieName('microsoft', PROD), 'one cookie per provider');
  assert.ok(!connectCookieName('google', PROD).includes('signin'), 'its own cookie, not the sign-in one');
  assert.throws(() => connectCookieName('other', PROD));
});

test('each connection gets a fresh random value', () => {
  const values = new Set(Array.from({ length: 50 }, () => createConnectNonce()));
  assert.equal(values.size, 50);
  assert.throws(() => buildConnectCookie('google', 'short'));
});

test('reading the cookie: exactly one well-formed value, only ASCII spaces stripped', () => {
  const nonce = createConnectNonce();
  const name = connectCookieName('google', DEV);
  assert.equal(readConnectCookie('google', `a=1; ${name}=${nonce}; b=2`, { env: DEV }), nonce);
  assert.equal(readConnectCookie('google', `${name}=  ${nonce}  `, { env: DEV }), nonce);
  assert.equal(readConnectCookie('google', [`a=1`, `${name}=${nonce}`], { env: DEV }), nonce);
  // Other whitespace is not stripped, so the value is rejected
  assert.equal(readConnectCookie('google', `${name}=\t${nonce}`, { env: DEV }), null);
  assert.equal(readConnectCookie('google', `${name}=${nonce}\u00a0`, { env: DEV }), null);
  // Two different values: refuse
  assert.equal(readConnectCookie('google', `${name}=${nonce}; ${name}=${createConnectNonce()}`, { env: DEV }), null);
  assert.equal(readConnectCookie('google', `${name}=not-a-value`, { env: DEV }), null);
  assert.equal(readConnectCookie('google', '', { env: DEV }), null);
  assert.equal(readConnectCookie('google', undefined, { env: DEV }), null);
  // The production cookie name is required in production
  assert.equal(readConnectCookie('google', `${name}=${nonce}`, { env: PROD }), null);
});

test('values match only when equal and well-formed', () => {
  const nonce = createConnectNonce();
  assert.equal(connectReturnMatches({ cookieNonce: nonce, stateNonce: nonce }), true);
  assert.equal(connectReturnMatches({ cookieNonce: nonce, stateNonce: createConnectNonce() }), false);
  assert.equal(connectReturnMatches({ cookieNonce: null, stateNonce: nonce }), false);
  assert.equal(connectReturnMatches({ cookieNonce: nonce, stateNonce: undefined }), false);
});

test('a connection returns to the browser that started it', () => {
  const now = 1_800_000_000_000;
  const { state, cookie } = startConnect({ provider: 'google', userId: 42, returnUrl: '/projects/7', encrypt, now, env: DEV });
  const result = verifyConnectReturn({ provider: 'google', state, cookieHeader: cookieHeaderFrom(cookie), decrypt, now: now + 1000, env: DEV });
  assert.deepEqual(result, { ok: true, userId: 42, returnPath: '/projects/7' });
});

test('a connect link opened in another browser is refused', () => {
  const now = 1_800_000_000_000;
  // The sender starts a connection and passes the provider link (with its state) to someone else
  const sender = startConnect({ provider: 'google', userId: 42, returnUrl: undefined, encrypt, now, env: DEV });
  // The other browser never got the sender's cookie: none, or one of its own
  const other = startConnect({ provider: 'google', userId: 99, returnUrl: undefined, encrypt, now, env: DEV });
  for (const cookieHeader of [undefined, '', cookieHeaderFrom(other.cookie)]) {
    const result = verifyConnectReturn({ provider: 'google', state: sender.state, cookieHeader, decrypt, now: now + 1000, env: DEV });
    assert.deepEqual(result, { ok: false, error: 'invalid_state' });
  }
});

test('an old state, a state without a value, or one that is not ours is refused', () => {
  const now = 1_800_000_000_000;
  const { state, cookie } = startConnect({ provider: 'google', userId: 42, returnUrl: undefined, encrypt, now, env: DEV });
  const cookieHeader = cookieHeaderFrom(cookie);
  assert.deepEqual(
    verifyConnectReturn({ provider: 'google', state, cookieHeader, decrypt, now: now + CONNECT_MAX_AGE_SECONDS * 1000 + 1, env: DEV }),
    { ok: false, error: 'expired_state' }
  );
  // A state made before this change: no value inside
  const oldStyle = encrypt(JSON.stringify({ provider: 'google', userId: 42, timestamp: now, returnUrl: '/x' }));
  assert.deepEqual(verifyConnectReturn({ provider: 'google', state: oldStyle, cookieHeader, decrypt, now, env: DEV }), { ok: false, error: 'invalid_state' });
  assert.deepEqual(verifyConnectReturn({ provider: 'google', state: '%%%', cookieHeader, decrypt, now, env: DEV }), { ok: false, error: 'invalid_state' });
  assert.deepEqual(verifyConnectReturn({ provider: 'google', state: encrypt('null'), cookieHeader, decrypt, now, env: DEV }), { ok: false, error: 'invalid_state' });
});

test('the return path stays on this site, at connect and at return', () => {
  const now = 1_800_000_000_000;
  for (const bad of ['https://elsewhere.example', '//elsewhere.example', '/\\elsewhere.example', 'javascript:alert(1)', '', 42]) {
    const { state, cookie } = startConnect({ provider: 'google', userId: 1, returnUrl: bad, encrypt, now, env: DEV });
    const result = verifyConnectReturn({ provider: 'google', state, cookieHeader: cookieHeaderFrom(cookie), decrypt, now, env: DEV });
    assert.equal(result.returnPath, DEFAULT_RETURN_PATH, `refused: ${String(bad)}`);
  }
  // Also checked on return, even if a state somehow carried a bad path
  const nonce = createConnectNonce();
  const forged = encrypt(JSON.stringify({ provider: 'google', userId: 1, timestamp: now, nonce, returnUrl: '//elsewhere.example' }));
  const result = verifyConnectReturn({
    provider: 'google',
    state: forged,
    cookieHeader: cookieHeaderFrom(buildConnectCookie('google', nonce, { env: DEV })),
    decrypt, now, env: DEV,
  });
  assert.equal(result.returnPath, DEFAULT_RETURN_PATH);
});

test('the success flag is added to the return path correctly', () => {
  assert.equal(withQuery('/a', 'success', 'google_connected'), '/a?success=google_connected');
  assert.equal(withQuery('/a?tab=2', 'success', 'x'), '/a?tab=2&success=x');
  assert.equal(withQuery('/a#calendar', 'success', 'x'), '/a?success=x#calendar');
});

test('the cookie is added without dropping cookies already set on the response', () => {
  const headers = {};
  const res = { getHeader: (n) => headers[n], setHeader: (n, v) => { headers[n] = v; } };
  appendCookie(res, 'a=1');
  res.setHeader('Set-Cookie', [...res.getHeader('Set-Cookie'), 'b=2']);
  appendCookie(res, 'c=3');
  assert.deepEqual(headers['Set-Cookie'], ['a=1', 'b=2', 'c=3']);
  const res2 = { getHeader: () => 'x=1', setHeader: (n, v) => { headers.two = v; } };
  appendCookie(res2, 'y=2');
  assert.deepEqual(headers.two, ['x=1', 'y=2']);
});

test('all four calendar connect routes use this check', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const provider of ['google', 'microsoft']) {
    const connect = await readFile(new URL(`../../src/pages/api/calendar-integrations/${provider}/connect.js`, import.meta.url), 'utf8');
    assert.match(connect, new RegExp(`startConnect\\(\\{ provider: '${provider}'`), `${provider} connect starts with startConnect for its provider`);
    assert.match(connect, /appendCookie\(res, cookie\)/, `${provider} connect sets the cookie`);
    assert.doesNotMatch(connect, /req\.query\.returnUrl \|\|/, `${provider} connect does not use the raw return path`);

    const callback = await readFile(new URL(`../../src/pages/api/calendar-integrations/${provider}/callback.js`, import.meta.url), 'utf8');
    assert.match(callback, new RegExp(`verifyConnectReturn\\(\\{ provider: '${provider}'`), `${provider} callback checks the return for its provider`);
    assert.match(callback, new RegExp(`buildClearConnectCookie\\('${provider}'\\)`), `${provider} callback clears the cookie`);
    assert.doesNotMatch(callback, /stateData/, `${provider} callback does not read the state on its own`);
    const storeAt = callback.indexOf('storeIntegration(');
    const checkAt = callback.indexOf('verifyConnectReturn(');
    assert.ok(checkAt !== -1 && storeAt > checkAt, `${provider} callback checks before it saves`);
  }
});

test('connecting Google and Microsoft at the same time: both complete', () => {
  const now = 1_800_000_000_000;
  const google = startConnect({ provider: 'google', userId: 5, returnUrl: undefined, encrypt, now, env: DEV });
  const microsoft = startConnect({ provider: 'microsoft', userId: 5, returnUrl: undefined, encrypt, now, env: DEV });
  // The browser holds both cookies
  const cookieHeader = `${cookieHeaderFrom(google.cookie)}; ${cookieHeaderFrom(microsoft.cookie)}`;
  assert.equal(verifyConnectReturn({ provider: 'google', state: google.state, cookieHeader, decrypt, now, env: DEV }).ok, true);
  assert.equal(verifyConnectReturn({ provider: 'microsoft', state: microsoft.state, cookieHeader, decrypt, now, env: DEV }).ok, true);
});

test("a state made for one provider is refused at the other provider's return", () => {
  const now = 1_800_000_000_000;
  const google = startConnect({ provider: 'google', userId: 5, returnUrl: undefined, encrypt, now, env: DEV });
  // Even with a Microsoft cookie holding the same value
  const nonce = JSON.parse(decrypt(google.state)).nonce;
  const cookieHeader = cookieHeaderFrom(buildConnectCookie('microsoft', nonce, { env: DEV }));
  assert.deepEqual(
    verifyConnectReturn({ provider: 'microsoft', state: google.state, cookieHeader, decrypt, now, env: DEV }),
    { ok: false, error: 'invalid_state' }
  );
});
