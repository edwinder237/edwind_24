// Run with: node --test tests/unit/calendarTokenRefresh.test.mjs
// Calendar token refresh: the Microsoft code exchange keeps the real refresh
// token, refresh uses it and keeps the rotated one, connections that hold the
// wrong kind of token go to "please reconnect" without a loop, and two syncs
// refreshing at once never lose the stored refresh token. No network: fetch is stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.MICROSOFT_CALENDAR_CLIENT_ID = 'test-client-id';
process.env.MICROSOFT_CALENDAR_CLIENT_SECRET = 'test-client-secret';
process.env.MICROSOFT_CALENDAR_REDIRECT_URI = 'https://example.test/callback';

const microsoft = await import('../../src/lib/calendar/microsoftCalendarService.js');
const { getValidAccessToken, hasAuthError, recordSyncFailure, GENERIC_SYNC_ERROR } = await import('../../src/lib/calendar/tokenRefresh.js');

// A fake ID token: three base64url parts, like the one stored before the fix
const FAKE_ID_TOKEN = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ0ZXN0In0.c2ln';

// ---------- fetch stub ----------

function stubFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const body = typeof init.body === 'string' ? Object.fromEntries(new URLSearchParams(init.body)) : null;
    calls.push({ url, body });
    const { status = 200, json } = handler(url, body);
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const isTokenEndpoint = (url) => url.includes('login.microsoftonline.com') && url.endsWith('/oauth2/v2.0/token');

// ---------- Microsoft service ----------

test('connecting keeps the real refresh token, never the ID token', async () => {
  const f = stubFetch((url) => {
    if (isTokenEndpoint(url)) {
      return { json: { access_token: 'access-1', refresh_token: 'refresh-1', id_token: FAKE_ID_TOKEN, expires_in: 3600 } };
    }
    return { json: { mail: 'person@example.test' } }; // Graph /me
  });
  try {
    const tokens = await microsoft.exchangeCodeForTokens('the-code');
    assert.equal(tokens.access_token, 'access-1');
    assert.equal(tokens.refresh_token, 'refresh-1');
    assert.notEqual(tokens.refresh_token, FAKE_ID_TOKEN);
    assert.equal(tokens.email, 'person@example.test');
    assert.ok(tokens.expiry_date > Date.now());

    const tokenCall = f.calls.find((c) => isTokenEndpoint(c.url));
    assert.equal(tokenCall.body.grant_type, 'authorization_code');
    assert.equal(tokenCall.body.code, 'the-code');
    assert.match(tokenCall.body.scope, /\boffline_access\b/);
  } finally {
    f.restore();
  }
});

test('connecting fails when Microsoft grants no refresh token', async () => {
  const f = stubFetch(() => ({ json: { access_token: 'access-1', expires_in: 3600 } }));
  try {
    await assert.rejects(microsoft.exchangeCodeForTokens('the-code'), /did not return a refresh token/);
  } finally {
    f.restore();
  }
});

test('refresh sends the stored refresh token and returns the rotated one', async () => {
  const f = stubFetch(() => ({ json: { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 } }));
  try {
    const tokens = await microsoft.refreshAccessToken('refresh-1');
    assert.deepEqual(
      { access_token: tokens.access_token, refresh_token: tokens.refresh_token },
      { access_token: 'access-2', refresh_token: 'refresh-2' }
    );
    assert.equal(f.calls[0].body.grant_type, 'refresh_token');
    assert.equal(f.calls[0].body.refresh_token, 'refresh-1');
  } finally {
    f.restore();
  }
});

test('refresh keeps the old refresh token when Microsoft does not rotate it', async () => {
  const f = stubFetch(() => ({ json: { access_token: 'access-2', expires_in: 3600 } }));
  try {
    const tokens = await microsoft.refreshAccessToken('refresh-1');
    assert.equal(tokens.refresh_token, 'refresh-1');
  } finally {
    f.restore();
  }
});

test('a stored ID token is refused as invalid_grant without calling Microsoft', async () => {
  const f = stubFetch(() => assert.fail('no network call expected'));
  try {
    await assert.rejects(microsoft.refreshAccessToken(FAKE_ID_TOKEN), /invalid_grant/);
    assert.equal(f.calls.length, 0);
  } finally {
    f.restore();
  }
});

test('token errors carry the error code only, never a token', async () => {
  const f = stubFetch(() => ({ status: 400, json: { error: 'invalid_grant', error_description: 'AADSTS70000: refresh-1 is bad' } }));
  try {
    await assert.rejects(microsoft.refreshAccessToken('refresh-1'), (error) => {
      assert.match(error.message, /invalid_grant/);
      assert.doesNotMatch(error.message, /refresh-1/);
      return true;
    });
  } finally {
    f.restore();
  }
});

// ---------- getValidAccessToken (database and providers stubbed) ----------

const enc = (s) => `enc(${s})`;
const dec = (s) => s.replace(/^enc\((.*)\)$/, '$1');
const NOW = 1_800_000_000_000;

function makeDb(row) {
  const db = { row: { ...row }, saves: 0, marks: [] };
  db.saveIfUnchanged = async (id, previous, data) => {
    if (db.row.refreshToken !== previous) return false;
    Object.assign(db.row, data);
    db.saves += 1;
    return true;
  };
  db.markAuthError = async (id, previous, message) => {
    if (db.row.refreshToken !== previous) return;
    db.marks.push(message);
    db.row.lastSyncError = message;
  };
  return db;
}

const expiredRow = () => ({
  id: 7,
  provider: 'microsoft',
  accessToken: enc('access-1'),
  refreshToken: enc('refresh-1'),
  tokenExpiresAt: new Date(NOW - 1000),
  lastSyncError: null,
});

test('a token that is still valid is returned without a refresh', async () => {
  const row = { ...expiredRow(), tokenExpiresAt: new Date(NOW + 60 * 60 * 1000) };
  const db = makeDb(row);
  let refreshes = 0;
  const token = await getValidAccessToken(row, {
    encrypt: enc, decrypt: dec, now: () => NOW,
    refresh: async () => { refreshes += 1; },
    saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
  });
  assert.equal(token, 'access-1');
  assert.equal(refreshes, 0);
});

test('an expired token is refreshed once, saved encrypted, and reused in the same run', async () => {
  const integration = expiredRow();
  const db = makeDb(integration);
  let refreshes = 0;
  const deps = {
    encrypt: enc, decrypt: dec, now: () => NOW,
    refresh: async (provider, rt) => {
      refreshes += 1;
      assert.equal(rt, 'refresh-1');
      return { access_token: 'access-2', refresh_token: 'refresh-2', expiry_date: NOW + 3600 * 1000 };
    },
    saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
  };
  assert.equal(await getValidAccessToken(integration, deps), 'access-2');
  assert.equal(await getValidAccessToken(integration, deps), 'access-2'); // second event, same run
  assert.equal(refreshes, 1);
  assert.equal(db.row.refreshToken, enc('refresh-2'));
  assert.equal(db.row.accessToken, enc('access-2'));
});

test('two syncs refreshing at once keep a refresh token that works', async () => {
  const db = makeDb(expiredRow());
  let n = 0;
  const deps = {
    encrypt: enc, decrypt: dec, now: () => NOW,
    refresh: async () => {
      n += 1;
      const mine = n;
      await new Promise((r) => setTimeout(r, 5)); // both are in flight together
      return { access_token: `access-${mine + 1}`, refresh_token: `refresh-${mine + 1}`, expiry_date: NOW + 3600 * 1000 };
    },
    saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
  };
  // Each sync loaded its own copy of the row
  const [a, b] = await Promise.all([
    getValidAccessToken(expiredRow(), deps),
    getValidAccessToken(expiredRow(), deps),
  ]);
  assert.ok(a && b);
  assert.equal(db.saves, 1, 'only the first refresh is saved');
  assert.match(db.row.refreshToken, /^enc\(refresh-[23]\)$/, 'the stored refresh token is a rotated one');
});

test('a refused refresh marks "please reconnect" once, and the run stops retrying', async () => {
  const integration = { ...expiredRow(), refreshToken: enc(FAKE_ID_TOKEN) };
  const db = makeDb(integration);
  let refreshes = 0;
  const deps = {
    encrypt: enc, decrypt: dec, now: () => NOW,
    refresh: async (provider, rt) => { refreshes += 1; return microsoft.refreshAccessToken(rt); },
    saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
  };
  await assert.rejects(getValidAccessToken(integration, deps), /Please reconnect/);
  assert.equal(db.marks.length, 1);
  assert.match(db.marks[0], /invalid_grant/);
  assert.doesNotMatch(db.marks[0], /eyJ/, 'no token in the stored message');
  assert.equal(hasAuthError(integration), true, 'the loop skips it from now on');
  // The error a caller stores as lastSyncError still reads as an auth error
  assert.equal(hasAuthError({ lastSyncError: db.marks[0] }), true);
  assert.equal(refreshes, 1);
});

test('a network error is not treated as "please reconnect"', async () => {
  const integration = expiredRow();
  const db = makeDb(integration);
  await assert.rejects(
    getValidAccessToken(integration, {
      encrypt: enc, decrypt: dec, now: () => NOW,
      refresh: async () => { throw new Error('fetch failed'); },
      saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
    }),
    /fetch failed/
  );
  assert.equal(db.marks.length, 0);
  assert.equal(hasAuthError(integration), false);
});

test('a refused refresh does not mark "please reconnect" if another sync already stored a new token', async () => {
  const integration = { ...expiredRow(), refreshToken: enc('refresh-old') };
  const db = makeDb({ ...integration, refreshToken: enc('refresh-new') }); // another sync refreshed meanwhile
  await assert.rejects(
    getValidAccessToken(integration, {
      encrypt: enc, decrypt: dec, now: () => NOW,
      refresh: async () => { throw new Error('Microsoft token request failed: invalid_grant'); },
      saveIfUnchanged: db.saveIfUnchanged, markAuthError: db.markAuthError,
    }),
    /Please reconnect/
  );
  assert.equal(db.marks.length, 0);
  assert.equal(db.row.lastSyncError, null);
});

function failureDb(row) {
  const db = makeDb(row);
  db.stored = [];
  db.storeError = async (id, message) => { db.stored.push(message); db.row.lastSyncError = message; };
  return db;
}

test('a failed sync that is not an auth error stores the fixed text, never the raw error', async () => {
  const integration = { ...expiredRow(), lastSyncError: null };
  const db = failureDb(integration);
  await recordSyncFailure(integration, new Error('Invalid `prisma.calendar_event_mappings.create()` invocation: Unique constraint failed'), db);
  assert.deepEqual(db.stored, [GENERIC_SYNC_ERROR]);
  assert.equal(db.marks.length, 0);
  assert.equal(hasAuthError({ lastSyncError: GENERIC_SYNC_ERROR }), false);
});

test('an auth error the refresh already recorded is not written again', async () => {
  const integration = { ...expiredRow(), lastSyncError: 'microsoft authorization expired (invalid_grant). Please reconnect your calendar.' };
  const db = failureDb(integration);
  await recordSyncFailure(integration, new Error(integration.lastSyncError), db);
  assert.equal(db.stored.length, 0);
  assert.equal(db.marks.length, 0);
});

test('an auth error from the calendar call itself is recorded as "please reconnect", conditionally', async () => {
  const integration = { ...expiredRow(), provider: 'google', lastSyncError: null };
  const db = failureDb(integration);
  await recordSyncFailure(integration, new Error('Request failed: invalid_grant'), db);
  assert.equal(db.stored.length, 0);
  assert.deepEqual(db.marks, ['google authorization expired (invalid_grant). Please reconnect your calendar.']);
  assert.equal(hasAuthError(integration), true, 'skipped for the rest of the run');

  // Not marked if another sync stored a new refresh token meanwhile
  const stale = { ...expiredRow(), refreshToken: enc('refresh-old'), lastSyncError: null };
  const db2 = failureDb({ ...stale, refreshToken: enc('refresh-new') });
  await recordSyncFailure(stale, new Error('access_denied'), db2);
  assert.equal(db2.marks.length, 0);
  assert.equal(db2.row.lastSyncError, null);
});

test('the sync service records failures only through recordSyncFailure', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../../src/lib/calendar/calendarSyncService.js', import.meta.url), 'utf8');
  // A failed sync never writes the raw error
  assert.doesNotMatch(source, /lastSyncError:\s*error/);
  assert.doesNotMatch(source, /lastSyncError:\s*errorMsg/);
  assert.match(source, /await recordSyncFailure\(integration, error, \{/);
  assert.match(source, /updateMany\(\{ where: \{ id, refreshToken: previousEncryptedRefreshToken \}, data: \{ lastSyncError: message \} \}\)/);
});

test('the token request gives up after a timeout', async () => {
  let signal;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    signal = init.signal;
    return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }), { status: 200 });
  };
  try {
    await microsoft.refreshAccessToken('refresh-1');
    assert.ok(signal instanceof AbortSignal, 'a timeout signal is passed to fetch');
  } finally {
    globalThis.fetch = original;
  }
});
