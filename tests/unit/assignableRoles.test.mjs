// Run with: node --test tests/unit/assignableRoles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOMER_ASSIGNABLE_ROLES,
  toAssignableRole,
  isPlatformOwnerRole
} from '../../src/lib/auth/assignableRoles.js';

test('only admin and member are assignable', () => {
  assert.deepEqual(CUSTOMER_ASSIGNABLE_ROLES, ['admin', 'member']);
});

test('assignable roles are normalized', () => {
  assert.equal(toAssignableRole('admin'), 'admin');
  assert.equal(toAssignableRole(' Admin '), 'admin');
  assert.equal(toAssignableRole('MEMBER'), 'member');
});

test('every other value is rejected', () => {
  for (const value of ['owner', 'Owner', ' OWNER ', 'organization admin', '', undefined, null, {}, ['admin'], 1]) {
    assert.equal(toAssignableRole(value), null, `expected ${JSON.stringify(value)} to be rejected`);
  }
});

test('the platform owner role is recognised in any casing', () => {
  assert.equal(isPlatformOwnerRole('owner'), true);
  assert.equal(isPlatformOwnerRole(' Owner '), true);
  assert.equal(isPlatformOwnerRole('admin'), false);
  assert.equal(isPlatformOwnerRole(null), false);
});
