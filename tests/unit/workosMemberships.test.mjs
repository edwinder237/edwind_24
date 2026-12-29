// Run with: node --test tests/unit/workosMemberships.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  membershipRoleSlug,
  findMembershipForOrganization,
  anyMembershipIsPlatformOwner
} from '../../src/lib/auth/workosMemberships.js';

const memberships = [
  { id: 'om_1', organizationId: 'org_a', role: { slug: 'member' } },
  { id: 'om_2', organizationId: 'org_b', role: { slug: 'admin' } },
  { id: 'om_3', organizationId: 'org_c', role: 'member' }
];

test('role slug is read from an object or a string', () => {
  assert.equal(membershipRoleSlug({ role: { slug: 'admin' } }), 'admin');
  assert.equal(membershipRoleSlug({ role: 'member' }), 'member');
  assert.equal(membershipRoleSlug({ role: {} }), null);
  assert.equal(membershipRoleSlug({}), null);
  assert.equal(membershipRoleSlug(null), null);
});

test('the membership for the requested organization is selected, not the first one', () => {
  assert.equal(findMembershipForOrganization(memberships, 'org_b').id, 'om_2');
  assert.equal(findMembershipForOrganization(memberships, 'org_c').id, 'om_3');
});

test('no membership is returned for an organization the user is not in', () => {
  assert.equal(findMembershipForOrganization(memberships, 'org_z'), null);
  assert.equal(findMembershipForOrganization(memberships, undefined), null);
  assert.equal(findMembershipForOrganization([], 'org_a'), null);
  assert.equal(findMembershipForOrganization(null, 'org_a'), null);
});

test('the platform owner role is found in any membership and either role shape', () => {
  assert.equal(anyMembershipIsPlatformOwner(memberships), false);
  assert.equal(anyMembershipIsPlatformOwner([...memberships, { organizationId: 'org_d', role: { slug: 'owner' } }]), true);
  assert.equal(anyMembershipIsPlatformOwner([{ organizationId: 'org_d', role: 'Owner' }]), true);
  assert.equal(anyMembershipIsPlatformOwner([]), false);
  assert.equal(anyMembershipIsPlatformOwner(undefined), false);
});
