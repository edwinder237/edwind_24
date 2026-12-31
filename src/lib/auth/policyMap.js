/**
 * Policy Mapping for WorkOS Roles → Application Permissions
 *
 * This file maps WorkOS organization roles to granular application permissions.
 * Permissions use the format: "resource:action" (e.g., "projects:create")
 * Wildcard "*" grants all actions for a resource (e.g., "projects:*")
 */
import { isPlatformOwnerRole } from './assignableRoles.js';
import { FULL_PERMISSION_ROLES, isAdmin } from './roleNormalization.js';

/**
 * Role-based permission mappings
 * These roles should match what you configure in WorkOS
 */
export const ROLE_PERMISSIONS = {
  /**
   * Admin - Full system access
   * Can manage everything across all sub_organizations
   * Note: "admin" (lowercase) is also supported for WorkOS compatibility
   */
  'Admin': [
    'projects:*',
    'sub_organizations:*',
    'users:*',
    'courses:*',
    'curriculums:*',
    'participants:*',
    'instructors:*',
    'reports:*',
    'settings:*',
    'assessments:*',
    'events:*'
  ],

  /**
   * owner - WorkOS assigns this to organization creators
   */
  'owner': [
    'projects:*',
    'sub_organizations:*',
    'users:*',
    'courses:*',
    'curriculums:*',
    'participants:*',
    'instructors:*',
    'reports:*',
    'settings:*',
    'assessments:*',
    'events:*'
  ],

  /**
   * admin (lowercase) - Same as Admin for WorkOS compatibility
   */
  'admin': [
    'projects:*',
    'sub_organizations:*',
    'users:*',
    'courses:*',
    'curriculums:*',
    'participants:*',
    'instructors:*',
    'reports:*',
    'settings:*',
    'assessments:*',
    'events:*'
  ],

  /**
   * Organization Admin - Organization-wide management
   * Can manage all sub_organizations within their organization
   */
  'Organization Admin': [
    'projects:read',
    'projects:create',
    'projects:update',
    'projects:delete',
    'sub_organizations:read',
    'sub_organizations:manage',
    'users:read',
    'users:invite',
    'users:update',
    'courses:*',
    'curriculums:*',
    'participants:*',
    'instructors:*',
    'training_recipients:create',
    'reports:read',
    'reports:export',
    'settings:read',
    'settings:update',
    'assessments:*',
    'events:*'
  ],

  /**
   * Project Manager - Project-level management
   * Can create and manage projects, participants, and schedules
   */
  'Project Manager': [
    'projects:read',
    'projects:create',
    'projects:update',
    'participants:read',
    'participants:create',
    'participants:update',
    'participants:manage',
    'instructors:read',
    'instructors:assign',
    'training_recipients:create',
    'courses:read',
    'curriculums:read',
    'reports:read',
    'events:create',
    'events:read',
    'events:update',
    'events:delete',
    'assessments:read',
    'assessments:view_results'
  ],

  /**
   * Instructor - Course facilitation and grading
   * Can manage course content, activities, and assess participants
   */
  'Instructor': [
    'courses:read',
    'courses:update',
    'curriculums:read',
    'participants:read',
    'projects:read',
    'events:read',
    'events:update',
    'assessments:read',
    'assessments:grade',
    'assessments:view_results',
    'activities:read',
    'activities:update',
    'modules:read',
    'modules:update'
  ],

  /**
   * instructor (lowercase) - Same as Instructor for WorkOS compatibility
   */
  'instructor': [
    'courses:read',
    'courses:update',
    'curriculums:read',
    'participants:read',
    'projects:read',
    'events:read',
    'events:update',
    'assessments:read',
    'assessments:grade',
    'assessments:view_results',
    'activities:read',
    'activities:update',
    'modules:read',
    'modules:update'
  ],

  /**
   * Participant - Learner access only
   * Can view their own courses, submit assignments, view own data
   */
  'Participant': [
    'courses:read',
    'own_data:read',
    'own_data:update',
    'own_assessments:read',
    'own_assessments:submit',
    'own_projects:read',
    'own_events:read'
  ],

  /**
   * Viewer - Read-only access
   * Can view but not modify anything
   */
  'Viewer': [
    'projects:read',
    'courses:read',
    'participants:read',
    'reports:read'
  ],

  /**
   * Member - Default role for organization members
   * Basic read access, typically upgraded to a more specific role
   */
  'Member': [
    'projects:read',
    'courses:read',
    'own_data:read'
  ]
};

/**
 * Role hierarchy for permission inheritance and comparison
 * Lower number = higher privilege
 */
export const ROLE_HIERARCHY = {
  'owner': 0, // WorkOS org creator
  'Admin': 0,
  'admin': 0, // WorkOS compatibility
  'Organization Admin': 1,
  'Project Manager': 2,
  'Instructor': 3,
  'instructor': 3, // WorkOS compatibility
  'Participant': 4,
  'Viewer': 5,
  'Member': 6
};

/**
 * The role in this file that a WorkOS role stands for, whatever its capitals
 * @param {string} workosRole - Role from WorkOS (e.g., "Admin", "Member")
 * @returns {string} A name from ROLE_PERMISSIONS; 'Member' for a role this file doesn't know
 */
export function policyRoleOf(workosRole) {
  const lowerRole = (workosRole || '').toLowerCase().trim();
  return Object.keys(ROLE_PERMISSIONS).find((name) => name.toLowerCase() === lowerRole) ?? 'Member';
}

/**
 * Maps a WorkOS role to application permissions
 * @param {string} workosRole - Role from WorkOS (e.g., "Admin", "Member")
 * @returns {string[]} Array of permission strings
 */
export function mapRoleToPermissions(workosRole) {
  return ROLE_PERMISSIONS[policyRoleOf(workosRole)];
}

/**
 * Checks if a role has a specific permission
 * Supports wildcard matching (e.g., "projects:*" grants "projects:create")
 *
 * @param {string[]} permissions - Array of permission strings
 * @param {string} requiredPermission - Permission to check (e.g., "projects:create")
 * @returns {boolean} True if permission is granted
 */
export function hasPermission(permissions, requiredPermission) {
  if (!permissions || !Array.isArray(permissions)) {
    return false;
  }

  const [resource, action] = requiredPermission.split(':');

  return permissions.some(permission => {
    if (permission === requiredPermission) {
      return true; // Exact match
    }

    const [permResource, permAction] = permission.split(':');

    // Check for wildcard match
    if (permResource === resource && permAction === '*') {
      return true; // Resource wildcard (e.g., "projects:*" grants "projects:create")
    }

    return false;
  });
}

/**
 * Gets hierarchy level for a role (case-insensitive)
 * @param {string} role - Role name
 * @returns {number} Hierarchy level (lower = higher privilege), defaults to 6
 */
export function getRoleHierarchyLevel(role) {
  return ROLE_HIERARCHY[policyRoleOf(role)];
}

/** How much a role may do, whatever its spelling: the lower the number, the more */
function rankOf(role) {
  if (isPlatformOwnerRole(role)) return 0;
  if (isAdmin(role)) return 1;
  if (FULL_PERMISSION_ROLES.includes(role.toLowerCase())) return 2; // everything but the administrator routes
  return 3 + getRoleHierarchyLevel(role);
}

/**
 * The role of the two that may do less
 * @param {string} role
 * @param {string|null} other - Without one, or when both may do the same, it is the first
 * @returns {string}
 */
export function lowerRole(role, other) {
  return other && rankOf(other) > rankOf(role) ? other : role;
}

/**
 * Checks if roleA is higher in hierarchy than roleB
 * @param {string} roleA - First role to compare
 * @param {string} roleB - Second role to compare
 * @returns {boolean} True if roleA has higher privileges than roleB
 */
export function isRoleHigherThan(roleA, roleB) {
  const levelA = ROLE_HIERARCHY[roleA] ?? 999;
  const levelB = ROLE_HIERARCHY[roleB] ?? 999;
  return levelA < levelB;
}

/**
 * Gets all permissions for multiple roles (useful for users with multiple memberships)
 * @param {string[]} roles - Array of WorkOS roles
 * @returns {string[]} Deduplicated array of all permissions
 */
export function getAllPermissionsForRoles(roles) {
  const allPermissions = new Set();

  roles.forEach(role => {
    const permissions = mapRoleToPermissions(role);
    permissions.forEach(perm => allPermissions.add(perm));
  });

  return Array.from(allPermissions);
}

/**
 * Validates if a permission string is properly formatted
 * @param {string} permission - Permission to validate
 * @returns {boolean} True if valid format
 */
export function isValidPermission(permission) {
  if (typeof permission !== 'string') return false;
  const parts = permission.split(':');
  return parts.length === 2 && parts[0].length > 0 && parts[1].length > 0;
}

/**
 * Export default configuration
 */
export default {
  ROLE_PERMISSIONS,
  ROLE_HIERARCHY,
  mapRoleToPermissions,
  getRoleHierarchyLevel,
  hasPermission,
  isRoleHigherThan,
  getAllPermissionsForRoles,
  isValidPermission
};
