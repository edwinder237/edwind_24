/**
 * Claims Builder
 *
 * Builds user permission claims from WorkOS memberships and local database state.
 * This is the core function that maps WorkOS data to our application's permission model.
 */

import prisma from '../prisma.js';
import { isDeleted } from '../organization/organizationState.js';
import { lowerRole, mapRoleToPermissions } from './policyMap.js';
import { createEmptyClaims, CLAIMS_CONFIG } from './claims.js';
import { SETTLED_MS, wasEnded } from './endedMemberships.js';
import { isActiveMembership, listMemberships, membershipRoleSlug } from './workosMemberships.js';

/**
 * Builds complete user claims from WorkOS memberships
 *
 * @param {string} workosUserId - WorkOS user ID
 * @param {Array} workOSMemberships - Array of WorkOS organization memberships
 * @returns {Promise<UserClaims>} Complete claims object
 */
export async function buildUserClaims(workosUserId, workOSMemberships) {
  try {
    // 1. Get user from local database
    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        sub_organizationId: true
      }
    });

    if (!dbUser) {
      return null;
    }

    // 2. Create base claims structure
    const claims = createEmptyClaims(dbUser.id, workosUserId, dbUser.email);

    // 3. Process each WorkOS organization membership that counts
    const organizationClaims = await Promise.all(
      workOSMemberships.filter(isActiveMembership).map(membership =>
        processOrganizationMembership(dbUser, membership)
      )
    );

    // 4. Filter out any null results and add to claims
    claims.organizations = organizationClaims.filter(org => org !== null);

    return claims;
  } catch (error) {
    console.error('Error building user claims:', error);
    throw error;
  }
}

/**
 * Processes a single WorkOS organization membership into a claim
 *
 * @param {Object} dbUser - User from database
 * @param {Object} workOSMembership - WorkOS membership object
 * @returns {Promise<OrganizationClaim|null>} Organization claim or null if org not found
 */
async function processOrganizationMembership(dbUser, workOSMembership) {
  try {
    // Normalize role - WorkOS returns role as an object {slug: "admin"} or string
    const role = typeof workOSMembership.role === 'object' ? workOSMembership.role.slug : workOSMembership.role;

    // 1. Find the local organization by WorkOS org ID
    const organization = await prisma.organizations.findUnique({
      where: { workos_org_id: workOSMembership.organizationId },
      include: {
        sub_organizations: true
      }
    });

    if (!organization) {
      return null;
    }

    // 2. Determine accessible sub_organizations
    const accessibleSubOrgs = await getAccessibleSubOrganizations(
      dbUser,
      organization,
      role
    );

    // 3. Build organization claim
    return {
      orgId: organization.id,
      workos_org_id: workOSMembership.organizationId,
      workos_membership_id: workOSMembership.id,
      role: role,
      permissions: mapRoleToPermissions(role),
      sub_organizations: accessibleSubOrgs,
      status: workOSMembership.status
    };
  } catch (error) {
    console.error('Error processing organization membership:', error);
    return null;
  }
}

/**
 * Determines which sub_organizations a user can access based on their role
 *
 * @param {Object} dbUser - User from database
 * @param {Object} organization - Organization with sub_organizations included
 * @param {string} role - User's role in the organization
 * @returns {Promise<number[]>} Array of accessible sub_organization IDs
 */
async function getAccessibleSubOrganizations(dbUser, organization, role) {
  // Normalize role for comparison
  const normalizedRole = (role || '').toLowerCase().trim();
  const adminRoles = ['admin', 'organization admin', 'org admin', 'org-admin', 'owner', 'administrator'];

  // Admin roles get access to ALL sub_organizations
  if (adminRoles.includes(normalizedRole)) {
    // Get all sub_organizations under this organization
    const allSubOrgs = await prisma.sub_organizations.findMany({
      where: { organizationId: organization.id },
      select: { id: true }
    });
    return allSubOrgs.map(subOrg => subOrg.id);
  }

  // For other roles, return specific sub_organizations they're assigned to
  // This could be based on:
  // 1. User's primary sub_organizationId
  // 2. Additional sub_org assignments (if you add a many-to-many table later)
  // 3. Project-based access

  const accessibleSubOrgs = [];

  // Add user's primary sub_organization if it belongs to this org
  if (dbUser.sub_organizationId) {
    const userSubOrg = await prisma.sub_organizations.findFirst({
      where: {
        id: dbUser.sub_organizationId,
        organizationId: organization.id
      }
    });

    if (userSubOrg) {
      accessibleSubOrgs.push(userSubOrg.id);
    }
  }

  // TODO: Add logic for additional sub_org access based on:
  // - Project assignments
  // - Instructor assignments
  // - Explicit sub_org memberships (if you add that table)

  return accessibleSubOrgs;
}

/**
 * The claims as our own records have them now. Claims are kept for some minutes; our rows are written with
 * every change that is made here, and always when the memberships are fetched. So when a row gives less, that
 * counts: nothing for a membership that ended or was taken out, and the lower one of two roles.
 *
 * @param {UserClaims|null} claims - Fetching them writes the rows, so these are read after that
 * @returns {Promise<UserClaims|null>}
 */
export async function asRecorded(claims) {
  if (!claims?.organizations?.length) return claims;
  const rows = await prisma.organization_memberships.findMany({
    where: { userId: claims.userId },
    select: { organizationId: true, status: true, workos_role: true }
  });
  const recorded = new Map(rows.map((row) => [row.organizationId, row]));
  return {
    ...claims,
    organizations: claims.organizations
      .filter(({ orgId }) => isActiveMembership(recorded.get(orgId)))
      .map((one) => {
        const role = lowerRole(one.role, recorded.get(one.orgId).workos_role);
        return { ...one, role, permissions: mapRoleToPermissions(role) };
      })
  };
}

/**
 * Rebuilds claims for a user by fetching fresh data from WorkOS
 *
 * @param {string} workosUserId - WorkOS user ID
 * @param {Object} workosClient - WorkOS SDK client instance
 * @returns {Promise<UserClaims>} Rebuilt claims
 */
export async function rebuildClaimsFromWorkOS(workosUserId, workosClient) {
  try {
    // Fetch fresh memberships from WorkOS API
    const memberships = await listMemberships(workosClient, workosUserId);

    // Build claims from fresh data
    const claims = await buildUserClaims(workosUserId, memberships);

    // Sync memberships to database cache
    await syncMembershipsToDatabase(workosUserId, memberships);

    return claims;
  } catch (error) {
    console.error('Error rebuilding claims from WorkOS:', error);
    throw error;
  }
}

/**
 * A row for a membership that has none here, unless it was ended here after the service was asked. One in an
 * organization that is being deleted counts as ended: it gives nothing, and says that they belonged somewhere.
 */
function addMembership(membership) {
  return prisma.$transaction(async (tx) => {
    // The person is held, so that this and ending a membership take turns
    await tx.user.updateMany({ where: { id: membership.userId }, data: { id: membership.userId } });
    const person = await tx.user.findUnique({ where: { id: membership.userId }, select: { info: true } });
    if (!person || wasEnded(person.info, membership.workos_membership_id)) return;
    const organization = await tx.organizations.findUnique({ where: { id: membership.organizationId }, select: { deletedAt: true, info: true } });
    const data = !organization || isDeleted(organization) ? { ...membership, status: 'inactive' } : membership;
    // Another request of theirs can have written it just now
    await tx.organization_memberships.createMany({ data: [data], skipDuplicates: true });
  });
}

/**
 * Syncs WorkOS organization memberships to local database cache. A row is written only when it changes,
 * and not when it was changed just before: see SETTLED_MS.
 *
 * @param {string} workosUserId - WorkOS user ID
 * @param {Array} workOSMemberships - As the service lists them, with or without the ones that are switched off
 * @returns {Promise<void>}
 */
export async function syncMembershipsToDatabase(workosUserId, workOSMemberships) {
  try {
    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId }
    });

    if (!dbUser) {
      return;
    }

    const settled = { updatedAt: { lte: new Date(Date.now() - SETTLED_MS) } };

    // Process each membership. One that isn't accepted yet is none
    for (const membership of workOSMemberships) {
      if (membership.status === 'pending') continue;

      // Find the local organization
      const organization = await prisma.organizations.findUnique({
        where: { workos_org_id: membership.organizationId }
      });

      if (!organization) {
        continue;
      }

      // Check if membership exists by either workos_membership_id OR userId+organizationId
      const existingMembership = await prisma.organization_memberships.findFirst({
        where: {
          OR: [
            { workos_membership_id: membership.id },
            {
              userId: dbUser.id,
              organizationId: organization.id
            }
          ]
        }
      });

      // One that ended doesn't come back while its organization is being deleted
      const staysEnded = existingMembership && !isActiveMembership(existingMembership) && isDeleted(organization);
      const current = {
        workos_membership_id: membership.id,
        workos_role: membershipRoleSlug(membership),
        status: isActiveMembership(membership) && !staysEnded ? 'active' : 'inactive'
      };

      if (!existingMembership) {
        await addMembership({ ...current, userId: dbUser.id, organizationId: organization.id, cached_at: new Date() });
      } else if (Object.keys(current).some((name) => existingMembership[name] !== current[name])) {
        const { id, workos_membership_id, status } = existingMembership;
        // One that ended and then another one: somebody who was invited again, and that counts at once
        const cameBack = !isActiveMembership(existingMembership) && workos_membership_id !== membership.id;
        await prisma.organization_memberships.updateMany({
          where: { id, ...(cameBack ? { workos_membership_id, status } : settled) },
          data: { ...current, cached_at: new Date() }
        });
      }
    }

    // Mark any memberships not in WorkOS as inactive
    const workOSMembershipIds = workOSMemberships.map(m => m.id);
    await prisma.organization_memberships.updateMany({
      where: {
        userId: dbUser.id,
        workos_membership_id: {
          notIn: workOSMembershipIds
        },
        status: 'active',
        ...settled
      },
      data: {
        status: 'inactive'
      }
    });

  } catch (error) {
    console.error('Error syncing memberships to database:', error);
    throw error;
  }
}

/**
 * Gets user's organization memberships from database cache
 * Useful for displaying user's orgs without calling WorkOS API
 *
 * @param {string} userId - Local database user ID
 * @returns {Promise<Array>} Array of cached memberships
 */
export async function getCachedMemberships(userId) {
  try {
    const memberships = await prisma.organization_memberships.findMany({
      where: {
        userId,
        status: 'active'
      },
      include: {
        organization: {
          select: {
            id: true,
            workos_org_id: true,
            title: true,
            logo_url: true
          }
        }
      },
      orderBy: {
        createdAt: 'asc'
      }
    });

    return memberships;
  } catch (error) {
    console.error('Error getting cached memberships:', error);
    return [];
  }
}

/**
 * Cleanup function to close Prisma connection
 */
export async function disconnectPrisma() {
}

/**
 * Export main functions
 */
export default {
  buildUserClaims,
  rebuildClaimsFromWorkOS,
  asRecorded,
  syncMembershipsToDatabase,
  getCachedMemberships,
  disconnectPrisma
};
