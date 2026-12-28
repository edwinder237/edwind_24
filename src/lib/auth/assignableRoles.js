/**
 * Roles a customer organization may hand out.
 *
 * 'owner' is the platform owner (Level 0): it unlocks the internal console
 * and bypasses plan checks. It is assigned in WorkOS by the platform only and
 * must never be accepted from a request body. Every endpoint that writes a
 * WorkOS role (role change, invitations, signup, onboarding) goes through
 * this file so the rule lives in one place.
 */

export const PLATFORM_OWNER_ROLE = 'owner';

export const CUSTOMER_ASSIGNABLE_ROLES = ['admin', 'member'];

/**
 * Normalize a requested role and check it against the allowed list.
 *
 * @param {unknown} role - Role taken from a request
 * @returns {string|null} The normalized role, or null if a customer may not assign it
 */
export function toAssignableRole(role) {
  if (typeof role !== 'string') return null;
  const normalized = role.toLowerCase().trim();
  return CUSTOMER_ASSIGNABLE_ROLES.includes(normalized) ? normalized : null;
}

/**
 * @param {unknown} role - A stored WorkOS role
 * @returns {boolean} True if the role is the platform owner role
 */
export function isPlatformOwnerRole(role) {
  return typeof role === 'string' && role.toLowerCase().trim() === PLATFORM_OWNER_ROLE;
}
