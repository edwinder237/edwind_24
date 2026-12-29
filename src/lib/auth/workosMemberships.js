/**
 * Helpers for reading WorkOS organization memberships.
 *
 * A user can belong to several organizations. Code that acts on "the user's
 * membership" must pick the one for the organization in the request, never
 * the first item of the list.
 */

import { isPlatformOwnerRole } from './assignableRoles.js';

/**
 * WorkOS returns a membership role as { slug } or as a plain string.
 *
 * @param {Object} membership - WorkOS organization membership
 * @returns {string|null} The role slug, or null if there is none
 */
export function membershipRoleSlug(membership) {
  const role = membership?.role;
  if (role && typeof role === 'object') {
    return typeof role.slug === 'string' ? role.slug : null;
  }
  return typeof role === 'string' ? role : null;
}

/**
 * @param {Array} memberships - WorkOS organization memberships of one user
 * @param {string} workosOrgId - WorkOS organization ID to look for
 * @returns {Object|null} The membership for that organization, or null
 */
export function findMembershipForOrganization(memberships, workosOrgId) {
  if (!Array.isArray(memberships) || !workosOrgId) return null;
  return memberships.find(m => m?.organizationId === workosOrgId) || null;
}

/**
 * @param {Array} memberships - WorkOS organization memberships of one user
 * @returns {boolean} True if any of them carries the platform owner role
 */
export function anyMembershipIsPlatformOwner(memberships) {
  return Array.isArray(memberships) && memberships.some(m => isPlatformOwnerRole(membershipRoleSlug(m)));
}
