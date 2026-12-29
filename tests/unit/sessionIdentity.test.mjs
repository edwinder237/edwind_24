// Run with: node --test tests/unit/sessionIdentity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, SESSION_MAX_AGE_SECONDS } from '../../src/lib/auth/sessionToken.js';
import {
  SESSION_COOKIE_NAME,
  LEGACY_IDENTITY_COOKIES,
  attachVerifiedIdentity,
  withVerifiedIdentity,
  buildSessionCookie,
  buildClearSessionCookies,
  buildClearLegacyCookies,
  getSessionPermissions
} from '../../src/lib/auth/sessionIdentity.js';

// Made-up secret, used by these tests only.
const ENV = { WORKOS_COOKIE_PASSWORD: 'unit-test-cookie-password-0123456789', NODE_ENV: 'test' };
const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
const OPTIONS = { now: NOW, env: ENV };

const ALICE = 'user_01ALICE0000000000000000001';
const BOB = 'user_01BOB000000000000000000002';
const ALICE_SESSION = 'session_01ALICE000000000000001';

const sessionFor = (userId, extra = {}) =>
  createSessionToken({ userId, sessionId: ALICE_SESSION, permissions: ['projects:read'], ...extra }, OPTIONS);

function request(cookieHeader) {
  return { headers: cookieHeader === undefined ? {} : { cookie: cookieHeader } };
}

function response() {
  const headers = {};
  return {
    headers,
    statusCode: 200,
    body: undefined,
    getHeader: (name) => headers[name.toLowerCase()],
    setHeader: (name, value) => {
      headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

/** Stands in for a protected route: like the app's routes, it trusts the user id cookie it is handed. */
const protectedRoute = (req, res) => {
  const userId = req.cookies.workos_user_id;
  if (!userId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  return res.status(200).json({ userId });
};

test('a request with no cookies is not signed in', () => {
  const req = request(undefined);
  assert.equal(attachVerifiedIdentity(req, response(), OPTIONS), null);
  assert.equal(req.auth, null);
  assert.deepEqual(req.cookies, {});
  assert.equal(req.headers.cookie, undefined);
});

test('a request carrying only the older identity cookies is not signed in', () => {
  const req = request(`workos_user_id=${ALICE}; workos_access_token=aaa.bbb.ccc; workos_session_id=${ALICE_SESSION}`);
  const res = response();

  assert.equal(attachVerifiedIdentity(req, res, OPTIONS), null);
  assert.equal(req.auth, null);
  assert.deepEqual(req.cookies, {});
  assert.equal(req.headers.cookie, undefined);

  // The stale cookies are removed from the browser too.
  assert.deepEqual(res.headers['set-cookie'], buildClearLegacyCookies(OPTIONS));
});

test('a protected route refuses a request without a verified session, and accepts one with it', async () => {
  const guarded = withVerifiedIdentity(protectedRoute, OPTIONS);

  const anonymous = response();
  await guarded(request(undefined), anonymous);
  assert.equal(anonymous.statusCode, 401);

  const olderCookiesOnly = response();
  await guarded(request(`workos_user_id=${ALICE}`), olderCookiesOnly);
  assert.equal(olderCookiesOnly.statusCode, 401);

  const expired = response();
  const oldSession = createSessionToken({ userId: ALICE }, { now: NOW - (SESSION_MAX_AGE_SECONDS + 1) * 1000, env: ENV });
  await guarded(request(`${SESSION_COOKIE_NAME}=${oldSession}`), expired);
  assert.equal(expired.statusCode, 401);

  const signedIn = response();
  await guarded(request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`), signedIn);
  assert.equal(signedIn.statusCode, 200);
  assert.deepEqual(signedIn.body, { userId: ALICE });
});

test('a valid session signs the request in and fills the older cookie names from it', () => {
  const req = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  const res = response();

  const identity = attachVerifiedIdentity(req, res, OPTIONS);

  assert.equal(identity.userId, ALICE);
  assert.equal(identity.sessionId, ALICE_SESSION);
  assert.deepEqual(identity.permissions, ['projects:read']);
  assert.equal(req.auth, identity);

  assert.equal(req.cookies.workos_user_id, ALICE);
  assert.equal(req.cookies.workos_session_id, ALICE_SESSION);
  assert.equal(req.cookies.workos_access_token, undefined);

  // Code that parses the raw header sees the same values.
  assert.match(req.headers.cookie, new RegExp(`(^|; )workos_user_id=${ALICE}(;|$)`));
  assert.match(req.headers.cookie, new RegExp(`(^|; )workos_session_id=${ALICE_SESSION}(;|$)`));
  assert.equal(res.headers['set-cookie'], undefined);
});

test('the verified session always wins over an older cookie naming someone else', () => {
  const session = `${SESSION_COOKIE_NAME}=${sessionFor(BOB)}`;
  const attempts = [
    `workos_user_id=${ALICE}; ${session}`,
    `${session}; workos_user_id=${ALICE}`,
    `workos_user_id=${ALICE}; workos_user_id=${ALICE}; ${session}; workos_user_id=${ALICE}`,
    ` workos_user_id = ${ALICE} ;${session}`,
    `workos_user_id="${ALICE}"; ${session}`,
    `${session};workos_user_id=${ALICE};workos_session_id=session_other`
  ];

  for (const header of attempts) {
    const req = request(header);
    attachVerifiedIdentity(req, response(), OPTIONS);

    assert.equal(req.auth.userId, BOB, header);
    assert.equal(req.cookies.workos_user_id, BOB, header);
    assert.equal(req.cookies.workos_session_id, ALICE_SESSION, header);
    assert.equal((req.headers.cookie.match(/workos_user_id=/g) || []).length, 1, header);
    assert.ok(!req.headers.cookie.includes(ALICE), header);
  }
});

test('a session that does not verify leaves the request signed out, older cookies or not', () => {
  const good = sessionFor(ALICE);
  const [version, payload, signature] = good.split('.');
  const tampered = `${version}.${payload}.${signature.slice(0, -2)}AA`;
  const fromAnotherKey = createSessionToken({ userId: ALICE }, { now: NOW, env: { WORKOS_COOKIE_PASSWORD: 'a-different-secret-that-is-long-enough-00' } });

  for (const value of [tampered, fromAnotherKey, 'not-a-token', '', ALICE]) {
    const req = request(`${SESSION_COOKIE_NAME}=${value}; workos_user_id=${ALICE}`);
    attachVerifiedIdentity(req, response(), OPTIONS);

    assert.equal(req.auth, null, value.slice(0, 20));
    assert.equal(req.cookies.workos_user_id, undefined);
    assert.ok(!/workos_user_id=/.test(req.headers.cookie || ''));
  }
});

test('when the session cookie appears twice, a verifying one is used', () => {
  const valid = sessionFor(ALICE);

  for (const header of [
    `${SESSION_COOKIE_NAME}=bogus; ${SESSION_COOKIE_NAME}=${valid}`,
    `${SESSION_COOKIE_NAME}=${valid}; ${SESSION_COOKIE_NAME}=bogus`
  ]) {
    const req = request(header);
    attachVerifiedIdentity(req, response(), OPTIONS);
    assert.equal(req.auth.userId, ALICE, header.slice(0, 40));
  }
});

test('cookie names are matched exactly, so look-alikes identify no one', () => {
  const req = request(`Workos_User_Id=${ALICE}; workos_user_id2=${ALICE}; xworkos_user_id=${ALICE}`);
  attachVerifiedIdentity(req, response(), OPTIONS);

  assert.equal(req.auth, null);
  assert.equal(req.cookies.workos_user_id, undefined);
});

test('other cookies pass through unchanged', () => {
  const header = `edwind_current_org=abc%3D%3D; __csrf=token123; ${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}; theme="dark"; flag`;
  const req = request(header);
  attachVerifiedIdentity(req, response(), OPTIONS);

  assert.equal(req.cookies.edwind_current_org, 'abc==');
  assert.equal(req.cookies.__csrf, 'token123');
  assert.equal(req.cookies.theme, 'dark');
  assert.ok(req.headers.cookie.startsWith('edwind_current_org=abc%3D%3D; __csrf=token123; '));
});

test('odd cookie names cannot change how cookies are read', () => {
  const req = request(`__proto__=x; constructor=y; ${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  attachVerifiedIdentity(req, response(), OPTIONS);

  assert.equal(Object.getPrototypeOf(req.cookies), Object.prototype);
  assert.equal(req.cookies.constructor, 'y');
  assert.equal(req.cookies.workos_user_id, ALICE);
});

test('a cookie header given as a list is handled like a single header', () => {
  const req = request([`workos_user_id=${ALICE}`, `${SESSION_COOKIE_NAME}=${sessionFor(BOB)}`]);
  attachVerifiedIdentity(req, response(), OPTIONS);
  assert.equal(req.cookies.workos_user_id, BOB);
});

test('the check runs once per request, however many wrappers call it', () => {
  const req = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  const first = attachVerifiedIdentity(req, response(), OPTIONS);
  const headerAfterFirst = req.headers.cookie;

  // A later wrapper cannot be talked into another answer by cookies added in between.
  req.headers.cookie = `workos_user_id=${BOB}`;
  const second = attachVerifiedIdentity(req, response(), OPTIONS);

  assert.equal(second, first);
  assert.equal(req.auth.userId, ALICE);
  assert.ok(headerAfterFirst.includes(`workos_user_id=${ALICE}`));
});

test('stale older cookies are cleared without dropping cookies already being set', () => {
  const req = request(`workos_user_id=${ALICE}`);
  const res = response();
  res.setHeader('Set-Cookie', 'other=1; Path=/');

  attachVerifiedIdentity(req, res, OPTIONS);

  assert.deepEqual(res.headers['set-cookie'], ['other=1; Path=/', ...buildClearLegacyCookies(OPTIONS)]);
});

test('it works without a response object', () => {
  const req = request(`workos_user_id=${ALICE}`);
  assert.equal(attachVerifiedIdentity(req, undefined, OPTIONS), null);
});

test('the session cookie is HttpOnly, same-site, seven days, and Secure in production', () => {
  const cookie = buildSessionCookie({ userId: ALICE, sessionId: ALICE_SESSION }, OPTIONS);
  assert.match(cookie, new RegExp(`^${SESSION_COOKIE_NAME}=v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+; HttpOnly; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; SameSite=Strict$`));

  const production = buildSessionCookie({ userId: ALICE }, { now: NOW, env: { ...ENV, NODE_ENV: 'production' } });
  assert.ok(production.endsWith('; SameSite=Strict; Secure'));

  // What is set is what is later accepted.
  const value = cookie.split(';')[0];
  const req = request(value);
  attachVerifiedIdentity(req, response(), OPTIONS);
  assert.equal(req.auth.userId, ALICE);
});

test('signing out clears the session cookie and the older ones', () => {
  const cleared = buildClearSessionCookies(OPTIONS);
  const names = cleared.map((cookie) => cookie.split('=')[0]);

  assert.deepEqual(names, [SESSION_COOKIE_NAME, ...LEGACY_IDENTITY_COOKIES]);
  for (const cookie of cleared) {
    assert.match(cookie, /^[a-z_]+=; HttpOnly; Path=\/; Max-Age=0; SameSite=Strict$/);
  }
});

test('sign-in permissions are read from the verified session only', () => {
  const signedIn = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  attachVerifiedIdentity(signedIn, response(), OPTIONS);
  assert.deepEqual(getSessionPermissions(signedIn), ['projects:read']);

  const anonymous = request('workos_access_token=aaa.eyJwZXJtaXNzaW9ucyI6WyJhZG1pbiJdfQ.ccc');
  attachVerifiedIdentity(anonymous, response(), OPTIONS);
  assert.deepEqual(getSessionPermissions(anonymous), []);
  assert.deepEqual(getSessionPermissions(undefined), []);
});
