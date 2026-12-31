// Run with: node --test tests/unit/productionSettings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MIN_SECRET_LENGTH as KEYS_MIN_LENGTH, getSessionKeys } from '../../src/lib/auth/sessionKeys.js';
import { isAccountId, parsePlatformAdminList } from '../../src/lib/auth/platformAdmins.js';
import { SETTINGS } from '../../src/lib/environment.js';

const require = createRequire(import.meta.url);
const guard = require('../../build-checks/production-settings.cjs');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Made-up values, used by these tests only.
const SECRET = 'made up for this test, '.repeat(2);
const ADMIN = 'user_01PLATFORMADMIN00000000001';
const HOST_PRODUCTION = { VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production' };
const GOOD = { ...HOST_PRODUCTION, SESSION_SECRET: SECRET, PLATFORM_ADMIN_USER_IDS: ADMIN };

const collect = () => {
  const lines = [];
  return { lines, warn: (line) => lines.push(line) };
};

test('on the host\'s production build, a good session secret and an admin list pass quietly', () => {
  const log = collect();
  const result = guard.enforceProductionSettings(GOOD, log);
  assert.deepEqual(result, { applies: true, errors: [], warnings: [] });
  assert.deepEqual(log.lines, []);
});

test('on the host\'s production build, a missing or short session secret stops the build', () => {
  const cases = [undefined, '', 'short', 'x'.repeat(31), 42, null];
  for (const value of cases) {
    const env = { ...GOOD, SESSION_SECRET: value };
    assert.throws(
      () => guard.enforceProductionSettings(env, collect()),
      /^Error: \[build\] Production build stopped\. SESSION_SECRET is missing or shorter than 32 characters, so nobody could sign in\. The version that is live now stays live\.$/,
      `stops for: ${String(value).slice(0, 10)}`
    );
  }

  // No other setting takes its place
  const allOthers = Object.fromEntries(Object.keys(SETTINGS).map((name) => [name, SECRET]));
  assert.throws(() => guard.enforceProductionSettings({ ...allOthers, ...GOOD, SESSION_SECRET: undefined }, collect()), /Production build stopped/);
});

test('the build stops exactly when the app itself would have no keys', () => {
  for (const value of [undefined, '', 'x'.repeat(31), 'x'.repeat(32), 'x'.repeat(64)]) {
    const env = { ...GOOD, SESSION_SECRET: value };
    const appHasKeys = getSessionKeys(env) !== null;
    const buildStops = guard.checkProductionSettings(env).errors.length > 0;
    assert.equal(buildStops, !appHasKeys, `secret of length ${value === undefined ? 'none' : value.length}`);
  }
  assert.equal(guard.MIN_SECRET_LENGTH, KEYS_MIN_LENGTH);
});

test('a missing or empty admin list only warns: the build goes on', () => {
  for (const value of [undefined, '', '   ', 'someone@example.com', '*', 'owner']) {
    const log = collect();
    const result = guard.enforceProductionSettings({ ...GOOD, PLATFORM_ADMIN_USER_IDS: value }, log);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(log.lines, ['[build] PLATFORM_ADMIN_USER_IDS holds no account id, so the owner console will refuse everyone.']);
  }
});

test('the warning appears exactly when the app would find nobody on the list', () => {
  for (const value of [undefined, '', ADMIN, `${ADMIN}, someone@example.com`, 'someone@example.com', `x${ADMIN}`]) {
    const appFindsSomeone = parsePlatformAdminList(value).ids.length > 0;
    const warns = guard.checkProductionSettings({ ...GOOD, PLATFORM_ADMIN_USER_IDS: value }).warnings.length > 0;
    assert.equal(warns, !appFindsSomeone, `list: ${String(value).slice(0, 20)}`);
  }
  for (const value of [ADMIN, 'user_short', 'USER_01PLATFORMADMIN00000000001', 'org_01PLATFORMADMIN000000000001']) {
    assert.equal(guard.ACCOUNT_ID_PATTERN.test(value), isAccountId(value), value);
  }
});

test('it does nothing outside the host\'s production build', () => {
  const elsewhere = [
    {}, // the pull-request check and local work: no host variables at all
    { NODE_ENV: 'production' }, // a production build made anywhere else
    { VERCEL: '1', VERCEL_ENV: 'preview', NODE_ENV: 'production' },
    { VERCEL: '1', VERCEL_ENV: 'development' },
    { VERCEL_ENV: 'Production' },
    { VERCEL_ENV: '' }
  ];
  for (const env of elsewhere) {
    const log = collect();
    assert.deepEqual(guard.enforceProductionSettings(env, log), { applies: false, errors: [], warnings: [] }, JSON.stringify(env));
    assert.deepEqual(log.lines, []);
  }
});

test('no message carries a value', () => {
  const log = collect();
  const env = { ...HOST_PRODUCTION, SESSION_SECRET: 'too-short-secret-value', PLATFORM_ADMIN_USER_IDS: 'not-an-id-value' };
  let message = '';
  try {
    guard.enforceProductionSettings(env, log);
  } catch (error) {
    message = error.message;
  }
  const said = [message, ...log.lines].join('\n');
  assert.ok(message.length > 0);
  assert.ok(!said.includes('too-short-secret-value') && !said.includes('not-an-id-value'));
});

test('the build configuration runs the check before anything else', () => {
  const config = readFileSync(`${ROOT}next.config.js`, 'utf8');
  const call = "require('./build-checks/production-settings.cjs').enforceProductionSettings();";
  assert.ok(config.includes(call));
  assert.ok(config.indexOf(call) < config.indexOf('const nextConfig = {'), 'before the configuration is made');

  const source = readFileSync(`${ROOT}build-checks/production-settings.cjs`, 'utf8');
  assert.doesNotMatch(source, /require\(|import /, 'the check loads nothing');
  assert.match(source, /return env\.VERCEL_ENV === 'production';/);
});
