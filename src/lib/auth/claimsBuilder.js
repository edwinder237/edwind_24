/**
 * Claims Builder
 *
 * Builds user permission claims from WorkOS memberships and local database state.
 * This is the core function that maps WorkOS data to our application's permission model.
 */

import prisma from '../prisma.js';
import { CLOCKS_DIFFER_MS, onDatabaseClock } from '../prisma/databaseClock.js';
import { isDeleted, isOff } from '../organization/organizationState.js';
import { isPlatformOwnerRole } from './assignableRoles.js';
import { FULL_PERMISSION_ROLES } from './roleNormalization.js';
import { lowerRole, mapRoleToPermissions } from './policyMap.js';
import { createEmptyClaims, CLAIMS_CONFIG } from './claims.js';
import { SETTLED_MS, wasEnded } from './endedMemberships.js';
import { isActiveMembership, listMemberships, membershipRoleSlug } from './workosMemberships.js';
import { logFailure } from '../errors/errorLog.js';

/**
 * Builds complete user claims from WorkOS memberships
 *
 * @param {string} workosUserId - WorkOS user ID
 * @param {Array} workOSMemberships - Array of WorkOS organization memberships
 * @param {number} [askedAt] - When the service was asked for them, before its answer
 * @returns {Promise<UserClaims>} Complete claims object
 */
export async function buildUserClaims(workosUserId, workOSMemberships, askedAt = Date.now()) {
  try {
    // 1. Get user from local database
    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true
      }
    });

    if (!dbUser) {
      return null;
    }

    // 2. Create base claims structure
    const claims = createEmptyClaims(dbUser.id, workosUserId, dbUser.email, askedAt);
    claims.issued_at = (await onDatabaseClock(prisma, askedAt)).getTime();

    // 3. Process each WorkOS organization membership that counts
    const organizationClaims = await Promise.all(
      workOSMemberships.filter(isActiveMembership).map(membership =>
        processOrganizationMembership(membership)
      )
    );

    // 4. Filter out any null results and add to claims
    claims.organizations = organizationClaims.filter(org => org !== null);

    return claims;
  } catch (error) {
    logFailure('Error building user claims:', error);
    throw error;
  }
}

/**
 * Processes a single WorkOS organization membership into a claim
 *
 * @param {Object} workOSMembership - WorkOS membership object
 * @returns {Promise<OrganizationClaim|null>} Organization claim or null if org not found
 */
async function processOrganizationMembership(workOSMembership) {
  try {
    // Normalize role - WorkOS returns role as an object {slug: "admin"} or string
    const role = typeof workOSMembership.role === 'object' ? workOSMembership.role.slug : workOSMembership.role;

    // 1. Find the local organization by WorkOS org ID
    const organization = await prisma.organizations.findUnique({
      where: { workos_org_id: workOSMembership.organizationId },
      select: { id: true }
    });

    if (!organization) {
      return null;
    }

    // 2. Build organization claim
    return {
      orgId: organization.id,
      workos_org_id: workOSMembership.organizationId,
      workos_membership_id: workOSMembership.id,
      role: role,
      permissions: mapRoleToPermissions(role),
      status: workOSMembership.status
    };
  } catch (error) {
    logFailure('Error processing organization membership:', error);
    return null;
  }
}

/**
 * The claims with the sub-organizations that somebody can choose from: all of them for who has every permission
 * in the organization, and otherwise the one they work in. Read when it is needed and never kept, so that one that
 * was added, or a role that changed, counts at once.
 *
 * @param {UserClaims|null} claims
 * @returns {Promise<UserClaims|null>}
 */
export async function withSubOrganizations(claims) {
  if (!claims?.organizations?.length) return claims;
  const [all, person] = await Promise.all([
    prisma.sub_organizations.findMany({
      where: { organizationId: { in: claims.organizations.map(({ orgId }) => orgId) } },
      select: { id: true, organizationId: true }
    }),
    prisma.user.findUnique({ where: { id: claims.userId }, select: { sub_organizationId: true } })
  ]);
  return {
    ...claims,
    organizations: claims.organizations.map((one) => {
      const isForAll = FULL_PERMISSION_ROLES.includes(one.role.toLowerCase().trim());
      const theirs = all.filter(({ id, organizationId }) => organizationId === one.orgId && (isForAll || id === person?.sub_organizationId));
      return { ...one, sub_organizations: theirs.map(({ id }) => id) };
    })
  };
}

/**
 * Whether a row was confirmed after the sign-in service was asked for these claims: by a change made here, or by
 * another server that asked later. `cached_at` moves only when the role is written, never with anything else. Both
 * times are by the database's clock.
 */
const isNewer = (row, claims) => row.cached_at > new Date(claims.issued_at + CLOCKS_DIFFER_MS);

/**
 * The claims as our own records have them now. Claims are kept for some minutes; our rows are written with
 * every change that is made here, and always when the memberships are fetched.
 *
 * - A row that is newer than the claims counts as it is, also when it gives more.
 * - An older one can only take away: the lower one of two roles counts.
 * - A membership that ended or was taken out gives nothing, whichever is newer.
 * - The role of the platform's owner is never taken from a row. Only the sign-in service gives it.
 *
 * @param {UserClaims|null} claims - Fetching them writes the rows, so these are read after that
 * @returns {Promise<UserClaims|null>}
 */
export async function asRecorded(claims) {
  if (!claims?.organizations?.length) return claims;
  const rows = await prisma.organization_memberships.findMany({
    where: { userId: claims.userId },
    select: { organizationId: true, workos_membership_id: true, status: true, workos_role: true, cached_at: true }
  });
  const recorded = new Map(rows.map((row) => [row.organizationId, row]));
  const countsFully = (row) => isNewer(row, claims) && !isPlatformOwnerRole(row.workos_role);
  const known = claims.organizations
    .filter(({ orgId }) => isActiveMembership(recorded.get(orgId)))
    .map((one) => {
      const row = recorded.get(one.orgId);
      const role = countsFully(row) ? row.workos_role : lowerRole(one.role, row.workos_role);
      return { ...one, role, permissions: mapRoleToPermissions(role) };
    });
  const isListed = new Set(claims.organizations.map(({ orgId }) => orgId));
  const since = rows.filter((row) => !isListed.has(row.organizationId) && isActiveMembership(row) && countsFully(row));
  return { ...claims, organizations: since.length ? [...known, ...await claimsOf(since)] : known };
}

/** The claims for memberships that came since, without those in an organization that is off */
async function claimsOf(rows) {
  const organizations = await prisma.organizations.findMany({
    where: { id: { in: rows.map(({ organizationId }) => organizationId) } },
    select: { id: true, workos_org_id: true, status: true, deletedAt: true, info: true }
  });
  return organizations.filter((one) => one.workos_org_id && !isOff(one) && !isDeleted(one)).map((organization) => {
    const { workos_membership_id, workos_role: role, status } = rows.find((row) => row.organizationId === organization.id);
    return { orgId: organization.id, workos_org_id: organization.workos_org_id, workos_membership_id, role, permissions: mapRoleToPermissions(role), status };
  });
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
    const askedAt = Date.now();
    const memberships = await listMemberships(workosClient, workosUserId);

    // Build claims from fresh data
    const claims = await buildUserClaims(workosUserId, memberships, askedAt);

    // Sync memberships to database cache
    await syncMembershipsToDatabase(workosUserId, memberships, askedAt);

    return claims;
  } catch (error) {
    logFailure('Error rebuilding claims from WorkOS:', error);
    throw error;
  }
}

/**
 * A row for a membership that has none here, unless it was ended here after the service was asked. One in an
 * organization that is being deleted counts as ended: it gives nothing, and says that they belonged somewhere.
 */
function addMembership(membership, now) {
  return prisma.$transaction(async (tx) => {
    // The person is held, so that this and ending a membership take turns
    await tx.user.updateMany({ where: { id: membership.userId }, data: { id: membership.userId } });
    const person = await tx.user.findUnique({ where: { id: membership.userId }, select: { info: true } });
    if (!person || wasEnded(person.info, membership.workos_membership_id, now)) return;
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
 * @param {number} [askedAt] - When the service was asked for them, by this server's clock: a row says so, and not when it was written
 * @returns {Promise<void>}
 */
export async function syncMembershipsToDatabase(workosUserId, workOSMemberships, askedAt = Date.now()) {
  try {
    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId }
    });

    if (!dbUser) {
      return;
    }

    const [now, cached_at] = [await onDatabaseClock(prisma), await onDatabaseClock(prisma, askedAt)];
    const settled = { updatedAt: { lte: new Date(now - SETTLED_MS) } };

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
        await addMembership({ ...current, userId: dbUser.id, organizationId: organization.id, cached_at, updatedAt: now }, now);
      } else if (Object.keys(current).some((name) => existingMembership[name] !== current[name])) {
        const { id, workos_membership_id, status } = existingMembership;
        // One that ended and then another one: somebody who was invited again, and that counts at once
        const cameBack = !isActiveMembership(existingMembership) && workos_membership_id !== membership.id;
        await prisma.organization_memberships.updateMany({
          where: { id, ...(cameBack ? { workos_membership_id, status } : settled) },
          data: { ...current, cached_at, updatedAt: now }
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
        status: 'inactive',
        updatedAt: now
      }
    });

  } catch (error) {
    logFailure('Error syncing memberships to database:', error);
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
    logFailure('Error getting cached memberships:', error);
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
