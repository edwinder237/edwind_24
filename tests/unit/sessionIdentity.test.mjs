// Run with: node --test tests/unit/sessionIdentity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, KEPT_AFTER_SECONDS, SESSION_MAX_AGE_SECONDS } from '../../src/lib/auth/sessionToken.js';
import {
  SESSION_COOKIE_NAME,
  USE_COOKIE_NAME,
  LEGACY_IDENTITY_COOKIES,
  attachVerifiedIdentity,
  withVerifiedIdentity,
  buildSessionCookie,
  buildClearSessionCookies,
  buildClearLegacyCookies,
  getSessionPermissions,
  getVerifiedUserId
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

test('cookies the framework already parsed from the browser are replaced, not kept', () => {
  // As the framework hands it over: req.cookies already holds what the browser sent.
  const plain = request(`workos_user_id=${ALICE}; workos_session_id=session_forged`);
  plain.cookies = { workos_user_id: ALICE, workos_session_id: 'session_forged', workos_access_token: 'a.b.c' };
  attachVerifiedIdentity(plain, response(), OPTIONS);
  assert.deepEqual(plain.cookies, {});

  // And as a lazy property that parses on first read, the way the framework defines it.
  const lazy = request(`workos_user_id=${ALICE}; ${SESSION_COOKIE_NAME}=${sessionFor(BOB)}`);
  Object.defineProperty(lazy, 'cookies', {
    configurable: true,
    enumerable: true,
    get() {
      const value = { workos_user_id: ALICE };
      Object.defineProperty(lazy, 'cookies', { configurable: true, enumerable: true, writable: true, value });
      return value;
    },
    set(value) {
      Object.defineProperty(lazy, 'cookies', { configurable: true, enumerable: true, writable: true, value });
    }
  });
  assert.equal(lazy.cookies.workos_user_id, ALICE); // read before the check, as other code might
  attachVerifiedIdentity(lazy, response(), OPTIONS);
  assert.equal(lazy.cookies.workos_user_id, BOB);
  assert.equal(lazy.auth.userId, BOB);
});

test('the rewritten header reads the same through the framework parser as through req.cookies', async (t) => {
  let parse;
  try {
    const { createRequire } = await import('node:module');
    parse = createRequire(import.meta.url)('next/dist/compiled/cookie').parse;
  } catch (error) {
    t.skip('the framework cookie parser is not available here');
    return;
  }

  // A fixed pseudo-random sequence, so a failure can be reproduced.
  let seed = 20270115;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (list) => list[Math.floor(next() * list.length)];

  const names = ['workos_user_id', 'workos_session_id', 'workos_access_token', SESSION_COOKIE_NAME, 'Workos_user_id', ' workos_user_id', 'workos_user_id ', '\tworkos_user_id', 'edwind_current_org', '__csrf', '__proto__', 'x', ''];
  const values = [ALICE, `"${ALICE}"`, BOB, sessionFor(ALICE), sessionFor(BOB), `"${sessionFor(BOB)}"`, 'bogus', '', 'a%3Db', '%E0%A4%A', 'a b', 'a=b=c', 'session_forged'];
  const separators = ['; ', ';', ' ; ', ';;', '; ;'];

  let signedInRounds = 0;
  let olderCookieOnlyRounds = 0;

  for (let round = 0; round < 3000; round += 1) {
    const parts = Array.from({ length: 1 + Math.floor(next() * 6) }, () => (next() < 0.1 ? pick(names) : `${pick(names)}${pick(['=', ' = ', '='])}${pick(values)}`));
    const header = parts.join(pick(separators));

    const req = request(header);
    attachVerifiedIdentity(req, response(), OPTIONS);

    const reparsed = parse(req.headers.cookie || '');
    const expectedUser = req.auth ? req.auth.userId : undefined;

    assert.equal(reparsed.workos_user_id, expectedUser, `raw header parse, input: ${JSON.stringify(header)}`);
    assert.equal(req.cookies.workos_user_id, expectedUser, `req.cookies, input: ${JSON.stringify(header)}`);
    assert.equal(reparsed.workos_session_id, req.auth ? req.auth.sessionId : undefined, `session id, input: ${JSON.stringify(header)}`);
    assert.equal(reparsed.workos_access_token, undefined, `access token, input: ${JSON.stringify(header)}`);
    assert.ok(expectedUser === undefined || expectedUser === ALICE || expectedUser === BOB);

    if (expectedUser) signedInRounds += 1;
    else if (/workos_user_id\s*=/.test(header)) olderCookieOnlyRounds += 1;
  }

  // The sequence really exercises both situations.
  assert.ok(signedInRounds > 100, `signed-in rounds: ${signedInRounds}`);
  assert.ok(olderCookieOnlyRounds > 100, `older-cookie-only rounds: ${olderCookieOnlyRounds}`);
});

test('the verified user id comes from the session check, never from a cookie', () => {
  const signedIn = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  attachVerifiedIdentity(signedIn, response(), OPTIONS);
  assert.equal(getVerifiedUserId(signedIn), ALICE);

  // A request that never went through the check identifies no one, whatever its cookies say.
  assert.equal(getVerifiedUserId({ headers: { cookie: `workos_user_id=${ALICE}` }, cookies: { workos_user_id: ALICE } }), null);
  assert.equal(getVerifiedUserId({ auth: { userId: 42 } }), null);
  assert.equal(getVerifiedUserId({ auth: null }), null);
  assert.equal(getVerifiedUserId(undefined), null);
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
  assert.match(cookie, new RegExp(`^${SESSION_COOKIE_NAME}=v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+; HttpOnly; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS + KEPT_AFTER_SECONDS}; SameSite=Strict$`));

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

  assert.deepEqual(names, [SESSION_COOKIE_NAME, USE_COOKIE_NAME, ...LEGACY_IDENTITY_COOKIES]);
  for (const cookie of cleared) {
    assert.match(cookie, /^[a-z_]+=; HttpOnly; Path=\/; Max-Age=0; SameSite=Strict$/);
  }
});

test('sign-in permissions are read from the verified session only', () => {
  const signedIn = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE)}`);
  attachVerifiedIdentity(signedIn, response(), OPTIONS);
  const now = { role: 'member', organizationId: 'org_1' };
  assert.deepEqual(getSessionPermissions(signedIn, now), ['projects:read'], 'from before the role was part of the session');

  const anonymous = request('workos_access_token=aaa.eyJwZXJtaXNzaW9ucyI6WyJhZG1pbiJdfQ.ccc');
  attachVerifiedIdentity(anonymous, response(), OPTIONS);
  assert.deepEqual(getSessionPermissions(anonymous, now), []);
  assert.deepEqual(getSessionPermissions(undefined, now), []);
});

test('sign-in permissions count only for the role and in the organization they came with', () => {
  const permissionsOf = (granted, now) => {
    const req = request(`${SESSION_COOKIE_NAME}=${sessionFor(ALICE, granted)}`);
    attachVerifiedIdentity(req, response(), OPTIONS);
    return getSessionPermissions(req, now);
  };
  const granted = { role: 'project-manager', organizationId: 'org_1' };
  assert.deepEqual(permissionsOf(granted, { ...granted }), ['projects:read']);
  for (const [why, now] of [['another role', { role: 'member' }], ['no role any more', { role: null }], ['another organization', { organizationId: 'org_2' }], ['no organization', { organizationId: null }]]) {
    assert.deepEqual(permissionsOf(granted, { ...granted, ...now }), [], why);
  }
  assert.deepEqual(permissionsOf({ role: null, organizationId: null }, { role: null, organizationId: null }), [], 'without a role nothing counts');
});
