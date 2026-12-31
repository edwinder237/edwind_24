/**
 * Permission Service
 *
 * Loads and checks user permissions from the database.
 * Handles app roles (Level 2-4) and organization-specific overrides.
 *
 * Permission Resolution:
 * 1. Level 0-1 (Admin/Client Admin) - Full access via WorkOS role
 * 2. Level 2-4 (App Roles) - Permissions from database with org overrides
 */

import prisma from '../prisma.js';
import { mapRoleToPermissions, getRoleHierarchyLevel } from './policyMap.js';
import { FULL_PERMISSION_ROLES } from './roleNormalization.js';

/**
 * What a WorkOS role gives by itself: to an administrator, and to somebody without an app role.
 * The owner console counts people by the same rule (lib/users/roleCounts.js).
 *
 * @param {string} workosRole - User's WorkOS role in the organization
 * @returns {Object} The same as getUserPermissions
 */
export function getSignInStanding(workosRole) {
  const normalizedWorkosRole = workosRole?.toLowerCase() || '';

  if (FULL_PERMISSION_ROLES.includes(normalizedWorkosRole)) {
    const isOwner = normalizedWorkosRole === 'owner';
    return {
      permissions: ['*:*'], // Wildcard = all permissions
      appRole: null,
      isAppAdmin: isOwner,
      isClientAdmin: true,
      hierarchyLevel: isOwner ? 0 : 1
    };
  }

  return {
    permissions: mapRoleToPermissions(workosRole),
    appRole: null,
    isAppAdmin: false,
    isClientAdmin: false,
    hierarchyLevel: getRoleHierarchyLevel(workosRole)
  };
}

/**
 * Get user's effective permissions for an organization
 *
 * @param {string} workosUserId - WorkOS user ID
 * @param {string} organizationId - Database organization ID
 * @param {string} workosRole - User's WorkOS role in this organization
 * @returns {Object} { permissions: string[], appRole: object|null, isAppAdmin: boolean, isClientAdmin: boolean }
 */
export async function getUserPermissions(workosUserId, organizationId, workosRole) {
  // Level 0-1 (Admin tier) needs no app role
  const signInStanding = getSignInStanding(workosRole);
  if (signInStanding.isClientAdmin) return signInStanding;

  // Get user's database record
  const dbUser = await prisma.user.findUnique({
    where: { workos_user_id: workosUserId },
    select: { id: true }
  });

  if (!dbUser) {
    // User not in database — fall back to policyMap based on WorkOS role
    return signInStanding;
  }

  // Get user's app role assignment for this organization
  const roleAssignment = await prisma.user_role_assignments.findUnique({
    where: {
      userId_organizationId: {
        userId: dbUser.id,
        organizationId: organizationId
      }
    },
    include: {
      role: {
        include: {
          role_permissions: {
            include: {
              permission: true
            }
          }
        }
      }
    }
  });

  if (!roleAssignment || !roleAssignment.role) {
    // No DB role assignment — fall back to policyMap (matches backend claimsBuilder behavior)
    return signInStanding;
  }

  // Get organization-specific overrides for this role
  const overrides = await prisma.organization_role_overrides.findMany({
    where: {
      organizationId: organizationId,
      roleId: roleAssignment.roleId
    },
    include: {
      permission: true
    }
  });

  // Build permission map from role's default permissions
  const permissionMap = new Map();

  for (const rp of roleAssignment.role.role_permissions) {
    permissionMap.set(rp.permission.key, true);
  }

  // Apply organization overrides
  for (const override of overrides) {
    if (override.isEnabled) {
      permissionMap.set(override.permission.key, true);
    } else {
      permissionMap.delete(override.permission.key);
    }
  }

  // Apply user-specific overrides (highest priority)
  const userOverrides = await prisma.user_permission_overrides.findMany({
    where: { userId: dbUser.id, organizationId },
    include: { permission: true }
  });

  for (const override of userOverrides) {
    if (override.isEnabled) {
      permissionMap.set(override.permission.key, true);
    } else {
      permissionMap.delete(override.permission.key);
    }
  }

  // Convert to array of permission keys
  const permissions = Array.from(permissionMap.keys());

  return {
    permissions,
    appRole: {
      id: roleAssignment.role.id,
      slug: roleAssignment.role.slug,
      name: roleAssignment.role.name,
      hierarchyLevel: roleAssignment.role.hierarchyLevel
    },
    isAppAdmin: false,
    isClientAdmin: false,
    hierarchyLevel: roleAssignment.role.hierarchyLevel
  };
}

/**
 * Check if user has a specific permission
 *
 * @param {string[]} userPermissions - User's permission array
 * @param {string} requiredPermission - Permission to check (e.g., 'projects:read')
 * @returns {boolean} True if user has permission
 */
export function hasPermission(userPermissions, requiredPermission) {
  if (!userPermissions || !Array.isArray(userPermissions)) {
    return false;
  }

  // Check for wildcard (full access)
  if (userPermissions.includes('*:*')) {
    return true;
  }

  // Exact match
  if (userPermissions.includes(requiredPermission)) {
    return true;
  }

  // Parse permission parts
  const [resource, action, scope] = requiredPermission.split(':');

  // Check for resource wildcard (e.g., 'projects:*' grants 'projects:read')
  if (userPermissions.includes(`${resource}:*`)) {
    return true;
  }

  // Check for action without scope (e.g., 'projects:read' grants 'projects:read:own')
  if (scope && userPermissions.includes(`${resource}:${action}`)) {
    return true;
  }

  return false;
}

/**
 * Check if user can access all items of a resource type
 * Checks for both the base permission and legacy permission names
 *
 * @param {string[]} userPermissions - User's permission array
 * @param {string} resource - Resource type (e.g., 'projects')
 * @returns {boolean} True if user can view all
 */
export function canViewAll(userPermissions, resource) {
  // Check new permission format
  if (hasPermission(userPermissions, `${resource}:read`)) {
    return true;
  }

  // Check legacy permission names
  const legacyPermissions = {
    projects: 'accessallprojects',
    courses: 'accessallcourses',
    participants: 'accessallparticipants',
    events: 'accessallevents'
  };

  if (legacyPermissions[resource] && userPermissions.includes(legacyPermissions[resource])) {
    return true;
  }

  return false;
}

/**
 * Check if user can only access assigned/own items
 *
 * @param {string[]} userPermissions - User's permission array
 * @param {string} resource - Resource type
 * @returns {boolean} True if limited to assigned items only
 */
export function canViewAssignedOnly(userPermissions, resource) {
  // If can view all, not limited to assigned
  if (canViewAll(userPermissions, resource)) {
    return false;
  }

  // Check for assigned scope
  return hasPermission(userPermissions, `${resource}:read:assigned`) ||
         hasPermission(userPermissions, `${resource}:read:own`) ||
         hasPermission(userPermissions, `${resource}:read:enrolled`);
}

export default {
  getUserPermissions,
  hasPermission,
  canViewAll,
  canViewAssignedOnly
};
