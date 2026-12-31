// Run with: node --test tests/unit/signInNotice.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSignInNotice, SIGN_IN_NOTICE_CODES } from '../../src/utils/signInNotice.js';

test('each known code has a notice in plain words', () => {
  assert.deepEqual([...SIGN_IN_NOTICE_CODES].sort(), ['account_inactive', 'authentication_failed', 'email_not_confirmed']);
  for (const code of SIGN_IN_NOTICE_CODES) {
    const notice = getSignInNotice(code);
    assert.equal(typeof notice, 'string');
    assert.ok(notice.length > 10);
  }
});

test('anything else in the address shows no notice, and never a non-text value', () => {
  const others = [
    // names every object has: they must not be read as notices
    '__proto__',
    'constructor',
    'toString',
    'valueOf',
    'hasOwnProperty',
    'isPrototypeOf',
    '__defineGetter__',
    // the address can carry the value twice, or not at all
    ['account_inactive', 'authentication_failed'],
    ['account_inactive'],
    undefined,
    null,
    '',
    'ACCOUNT_INACTIVE',
    'account_inactive ',
    'unknown_code',
    0,
    {},
    true
  ];

  for (const value of others) {
    assert.equal(getSignInNotice(value), null, JSON.stringify(value) ?? String(value));
  }
});
