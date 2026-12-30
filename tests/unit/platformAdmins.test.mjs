// Run with: node --test tests/unit/platformAdmins.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken } from '../../src/lib/auth/sessionToken.js';
import { SESSION_COOKIE_NAME, attachVerifiedIdentity } from '../../src/lib/auth/sessionIdentity.js';
import {
  PLATFORM_ADMIN_LIST_ENV,
  isAccountId,
  parsePlatformAdminList,
  isPlatformAdmin,
  describePlatformAdminList,
  asksToDeactivate,
  createPlatformScope
} from '../../src/lib/auth/platformAdmins.js';

// Made-up accounts and secret, used by these tests only.
const PLATFORM_ADMIN = 'user_01PLATFORMADMIN00000000001';
const SECOND_ADMIN = 'user_01SECONDADMIN000000000002';
const CUSTOMER_ADMIN = 'user_01CUSTOMERADMIN00000000003';
const OWNER_ROLE_NOT_LISTED = 'user_01OWNERROLEONLY00000000004';

const SESSION_ENV = { WORKOS_COOKIE_PASSWORD: 'unit-test-cookie-password-0123456789', NODE_ENV: 'test' };
const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);

const listEnv = (value) => (value === undefined ? {} : { [PLATFORM_ADMIN_LIST_ENV]: value });

// A request as it reaches a scope: the session check has already run on it.
function requestFrom(userId) {
  const req = { headers: {} };
  if (userId) {
    const token = createSessionToken(
      { userId, sessionId: 'session_01UNITTEST0000000000001', permissions: [] },
      { now: NOW, env: SESSION_ENV }
    );
    req.headers.cookie = `${SESSION_COOKIE_NAME}=${token}`;
  }
  attachVerifiedIdentity(req, null, { now: NOW, env: SESSION_ENV });
  return req;
}

function response() {
  return {
    statusCode: null,
    body: null,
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

// Runs a request through the platform scope and reports what happened.
async function run({ userId, list, account, findAccount }) {
  const lookups = [];
  const scope = createPlatformScope({
    env: listEnv(list),
    findAccount:
      findAccount ||
      (async (id) => {
        lookups.push(id);
        return account === undefined ? { id: 'db-account-1', isActive: true } : account;
      })
  });

  let reached = null;
  const handler = scope(async (req, res) => {
    reached = req.platformAdmin;
    return res.status(200).json({ ok: true });
  });

  const req = requestFrom(userId);
  const res = response();
  await handler(req, res);
  return { status: res.statusCode, body: res.body, reached, lookups };
}

// ---------------------------------------------------------------- the list

test('an account id has the provider\'s shape', () => {
  assert.equal(isAccountId(PLATFORM_ADMIN), true);
  for (const value of ['', 'user_', 'user_short', 'USER_01PLATFORMADMIN00000000001', 'org_01PLATFORMADMIN000000000001',
    'someone@example.com', ' user_01PLATFORMADMIN00000000001', 'user_01PLATFORMADMIN0000000000!', null, undefined, 42, {},
    [PLATFORM_ADMIN]]) {
    assert.equal(isAccountId(value), false, `not an account id: ${String(value)}`);
  }
});

test('the list is read from text, split on commas, spaces and new lines', () => {
  assert.deepEqual(parsePlatformAdminList(`${PLATFORM_ADMIN},${SECOND_ADMIN}`), { ids: [PLATFORM_ADMIN, SECOND_ADMIN], ignored: 0 });
  assert.deepEqual(parsePlatformAdminList(` ${PLATFORM_ADMIN} ,\n ${SECOND_ADMIN}\t`), { ids: [PLATFORM_ADMIN, SECOND_ADMIN], ignored: 0 });
  assert.deepEqual(parsePlatformAdminList(`${PLATFORM_ADMIN},${PLATFORM_ADMIN}`), { ids: [PLATFORM_ADMIN], ignored: 0 });
});

test('no list, an empty list or a list of something else holds nobody', () => {
  for (const value of [undefined, null, '', '   ', ',,,', 42, {}, [PLATFORM_ADMIN]]) {
    assert.deepEqual(parsePlatformAdminList(value).ids, [], `holds nobody: ${String(value)}`);
  }
});

test('entries that are not account ids are left out and counted', () => {
  const parsed = parsePlatformAdminList(`someone@example.com, ${PLATFORM_ADMIN}, *, owner, admin`);
  assert.deepEqual(parsed, { ids: [PLATFORM_ADMIN], ignored: 4 });
});

test('only an account on the list is a platform admin', () => {
  const env = listEnv(`${PLATFORM_ADMIN},${SECOND_ADMIN}`);
  assert.equal(isPlatformAdmin(PLATFORM_ADMIN, env), true);
  assert.equal(isPlatformAdmin(SECOND_ADMIN, env), true);
  assert.equal(isPlatformAdmin(CUSTOMER_ADMIN, env), false);
});

test('nobody is a platform admin without a list', () => {
  for (const env of [listEnv(undefined), listEnv(''), listEnv('   '), listEnv('*'), listEnv('true'), listEnv('owner')]) {
    assert.equal(isPlatformAdmin(PLATFORM_ADMIN, env), false);
  }
});

test('the match is exact: no prefix, no other case, no wildcard, no list passed as the id', () => {
  const env = listEnv(PLATFORM_ADMIN);
  for (const value of [PLATFORM_ADMIN.slice(0, -1), `${PLATFORM_ADMIN}0`, PLATFORM_ADMIN.toLowerCase(), ` ${PLATFORM_ADMIN}`,
    `${PLATFORM_ADMIN},${CUSTOMER_ADMIN}`, [PLATFORM_ADMIN], { toString: () => PLATFORM_ADMIN }, '', null, undefined, '*',
    '__proto__', 'constructor']) {
    assert.equal(isPlatformAdmin(value, env), false, `not a platform admin: ${String(value)}`);
  }
});

test('the log line counts the accounts and never names them', () => {
  const line = describePlatformAdminList(listEnv(`${PLATFORM_ADMIN}, ${SECOND_ADMIN}, someone@example.com`));
  assert.equal(line, '[platform] 2 accounts on the platform admin list, 1 entry left out (not an account id)');
  assert.ok(!line.includes(PLATFORM_ADMIN) && !line.includes('example.com'));
  assert.equal(describePlatformAdminList(listEnv(undefined)), '[platform] 0 accounts on the platform admin list');
  assert.equal(describePlatformAdminList(listEnv(PLATFORM_ADMIN)), '[platform] 1 account on the platform admin list');
});

test('anything but leaving the active state alone or switching it on counts as a deactivation', () => {
  assert.equal(asksToDeactivate(undefined), false, 'left alone');
  assert.equal(asksToDeactivate(true), false, 'switched on');

  // Switched off, or an odd value that must never slip past as "not a deactivation".
  for (const value of [false, null, 0, '', 'false', 'true', 'no', 1, {}, [], NaN]) {
    assert.equal(asksToDeactivate(value), true, `counts as a deactivation: ${JSON.stringify(value)}`);
  }
});

// --------------------------------------------------------------- the scope

test('a listed account with an active account here gets through', async () => {
  const result = await run({ userId: PLATFORM_ADMIN, list: PLATFORM_ADMIN });
  assert.equal(result.status, 200);
  assert.deepEqual(result.reached, { userId: PLATFORM_ADMIN, accountId: 'db-account-1' });
  assert.deepEqual(result.lookups, [PLATFORM_ADMIN]);
});

test('a customer admin is refused, and the route code does not run', async () => {
  const result = await run({ userId: CUSTOMER_ADMIN, list: PLATFORM_ADMIN });
  assert.equal(result.status, 403);
  assert.equal(result.body.code, 'PLATFORM_ADMIN_REQUIRED');
  assert.equal(result.reached, null);
  assert.deepEqual(result.lookups, [], 'refused before any lookup');
});

test('an account that holds the owner role but is not on the list is refused', async () => {
  // The scope never asks for a role: whatever the account holds elsewhere, only the list counts.
  const result = await run({
    userId: OWNER_ROLE_NOT_LISTED,
    list: PLATFORM_ADMIN,
    account: { id: 'db-account-4', isActive: true, role: 'owner', workos_role: 'owner' }
  });
  assert.equal(result.status, 403);
  assert.equal(result.reached, null);
});

test('a request without a verified session is refused with 401', async () => {
  const result = await run({ userId: null, list: PLATFORM_ADMIN });
  assert.equal(result.status, 401);
  assert.equal(result.reached, null);
  assert.deepEqual(result.lookups, []);
});

test('an identity the session check did not verify is not used', async () => {
  const scope = createPlatformScope({ env: listEnv(PLATFORM_ADMIN), findAccount: async () => ({ id: 'db-account-1', isActive: true }) });
  let reached = false;
  const handler = scope(async (req, res) => {
    reached = true;
    return res.status(200).json({});
  });

  // The id is offered everywhere a request can carry one, but there is no verified session.
  const req = {
    headers: { cookie: `workos_user_id=${PLATFORM_ADMIN}`, 'x-user-id': PLATFORM_ADMIN },
    cookies: { workos_user_id: PLATFORM_ADMIN },
    query: { userId: PLATFORM_ADMIN },
    body: { userId: PLATFORM_ADMIN },
    auth: null
  };
  const res = response();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(reached, false);
});

test('with no list, an empty list or a wildcard, even the owner is refused', async () => {
  for (const list of [undefined, '', '  ', '*', 'owner', 'true']) {
    const result = await run({ userId: PLATFORM_ADMIN, list });
    assert.equal(result.status, 403, `refused with list: ${String(list)}`);
    assert.equal(result.reached, null);
  }
});

test('a listed account that is deactivated or unknown here is refused', async () => {
  for (const account of [null, { id: 'db-account-1', isActive: false }, { id: 'db-account-1' }, { id: 'db-account-1', isActive: 'true' }]) {
    const result = await run({ userId: PLATFORM_ADMIN, list: PLATFORM_ADMIN, account });
    assert.equal(result.status, 403, `refused for account: ${JSON.stringify(account)}`);
    assert.equal(result.reached, null);
  }
});

test('when the account lookup fails, the request is refused and the route code does not run', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const result = await run({
      userId: PLATFORM_ADMIN,
      list: PLATFORM_ADMIN,
      findAccount: async () => {
        throw new Error('database is down');
      }
    });
    assert.equal(result.status, 503);
    assert.equal(result.reached, null);
  } finally {
    console.error = quiet;
  }
});

test('the scope cannot be built without a way to look the account up', () => {
  assert.throws(() => createPlatformScope({}), /findAccount/);
  assert.throws(() => createPlatformScope({ findAccount: 'not a function' }), /findAccount/);
});
