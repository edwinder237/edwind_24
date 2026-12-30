// Run with: node --test tests/unit/returnPath.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeReturnPath, safeReturnPath } from '../../src/lib/auth/returnPath.js';

const FALLBACK = '/auth/post-logout';

test('paths on this site are accepted as given', () => {
  for (const path of ['/', '/auth/post-logout', '/?error=account_inactive', '/projects/12?tab=agenda#notes', '/a/b/c', '/%2Fencoded']) {
    assert.equal(isSafeReturnPath(path), true, path);
    assert.equal(safeReturnPath(path, FALLBACK), path);
  }
});

test('anything that could lead to another site falls back to the default', () => {
  const rejected = [
    '//evil.example',
    '//evil.example/path',
    '/\\evil.example',
    '\\\\evil.example',
    '/\\/evil.example',
    '/path\\with\\backslash',
    'https://evil.example',
    'http://evil.example/',
    'javascript:alert(1)',
    'evil.example',
    '@evil.example',
    '.evil.example',
    '?next=/x',
    ' /leading-space',
    '/with space',
    '/tab\there',
    '/line\nbreak',
    '/carriage\rreturn',
    '/null\u0000byte',
    '/\u0085next-line'
  ];

  for (const value of rejected) {
    assert.equal(isSafeReturnPath(value), false, JSON.stringify(value));
    assert.equal(safeReturnPath(value, FALLBACK), FALLBACK, JSON.stringify(value));
  }
});

test('values that are not a single piece of text fall back to the default', () => {
  for (const value of [undefined, null, '', 0, 1, true, {}, ['/a'], ['/a', '//evil.example'], `/${'a'.repeat(2001)}`]) {
    assert.equal(safeReturnPath(value, FALLBACK), FALLBACK, JSON.stringify(value)?.slice(0, 40));
  }
});

test('an accepted path, joined to the site address, stays on the site', () => {
  const base = 'https://app.example';
  for (const path of ['/', '/?error=account_inactive', '/auth/post-logout', '/%2F%2Fevil.example']) {
    assert.equal(new URL(`${base}${safeReturnPath(path, FALLBACK)}`).origin, base, path);
    // And as a redirect target on its own, a browser resolves it against the site too.
    assert.equal(new URL(safeReturnPath(path, FALLBACK), base).origin, base, path);
  }
  for (const attempt of ['//evil.example', '/\\evil.example', '@evil.example', '.evil.example', 'evil.example']) {
    assert.equal(new URL(`${base}${safeReturnPath(attempt, FALLBACK)}`).origin, base, attempt);
    assert.equal(new URL(safeReturnPath(attempt, FALLBACK), base).origin, base, attempt);
  }
});
