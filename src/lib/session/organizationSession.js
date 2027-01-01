/**
 * Organization Session Management
 * Manages current organization context via encrypted cookies
 *
 * Cookie stores: DB organization.id (UUID)
 * Validates: User membership before setting
 * Caching: Uses claimsCache for fast membership lookups
 */

import { serialize, parse } from 'cookie';
import { encrypt, decrypt } from '../crypto/index.js';
import { getCachedClaims } from '../auth/claimsCache.js';
import { ofPerson } from '../organization/organizationsOf.js';
import { isOff } from '../organization/organizationState.js';
import prisma from '../prisma.js';
import { logFailure } from '../errors/errorLog.js';

const ORG_COOKIE_NAME = 'edwind_current_org';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

/**
 * Get current organization ID from encrypted cookie. The cookie names no person: on a shared
 * computer it can be somebody else's. So it doesn't count for somebody without an organization,
 * for whom the session check sets req.orgContext to null.
 * @param {NextApiRequest} req - Request object
 * @returns {string|null} organization.id (UUID) or null
 */
export async function getCurrentOrganization(req) {
  if (req.orgContext === null) return null;
  try {
    const cookies = parse(req.headers.cookie || '');
    const encryptedOrg = cookies[ORG_COOKIE_NAME];

    if (!encryptedOrg) {
      return null;
    }

    // Decrypt cookie data
    const data = decrypt(encryptedOrg);

    if (!data || !data.organizationId) {
      return null;
    }

    return data.organizationId;
  } catch (error) {
    logFailure('Error reading organization cookie:', error);
    return null;
  }
}

/**
 * Set current organization in encrypted cookie
 * Validates user has access to the organization before setting
 *
 * @param {NextApiRequest} req - Request object
 * @param {NextApiResponse} res - Response object
 * @param {string} organizationId - DB organization.id (UUID)
 * @param {WorkOS} workos - WorkOS instance
 * @throws {Error} If user doesn't have access to organization
 */
export async function setCurrentOrganization(req, res, organizationId, workos) {
  try {
    // Validate organizationId is provided
    if (!organizationId) {
      throw new Error('organizationId is required');
    }

    // Get user claims to verify membership
    const claims = await getCachedClaims(req, workos);

    if (!claims || !claims.organizations || claims.organizations.length === 0) {
      throw new Error('User has no organization memberships');
    }

    // Fetch the organization from DB to get workos_org_id
    const organization = await prisma.organizations.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        workos_org_id: true,
        title: true
      }
    });

    if (!organization) {
      throw new Error('Organization not found');
    }

    // Verify user has access to this organization
    const hasAccess = claims.organizations.some(
      org => org.workos_org_id === organization.workos_org_id
    );

    if (!hasAccess) {
      throw new Error('User does not have access to this organization');
    }

    // Encrypt organization data
    const encryptedData = encrypt({
      organizationId: organization.id,
      workosOrgId: organization.workos_org_id,
      title: organization.title,
      setAt: new Date().toISOString()
    });

    // Set cookie
    const cookie = serialize(ORG_COOKIE_NAME, encryptedData, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE,
      path: '/'
    });

    res.setHeader('Set-Cookie', cookie);

    return {
      organizationId: organization.id,
      workosOrgId: organization.workos_org_id,
      title: organization.title
    };

  } catch (error) {
    logFailure('Error setting organization cookie:', error);
    throw error;
  }
}

/**
 * Whether none of a person's organizations is on
 * @param {UserClaims} claims
 * @returns {Promise<boolean>}
 */
export async function areAllOff(claims) {
  const found = await prisma.organizations.findMany({
    where: { workos_org_id: { in: claims.organizations.map((org) => org.workos_org_id) } },
    select: { status: true, deletedAt: true }
  });
  return found.every(isOff);
}

/**
 * Get user's available organizations from claims, without those that are off
 * Returns list with DB IDs for organization switcher. A failure is thrown: an empty list says there are none
 *
 * @param {NextApiRequest} req - Request object
 * @param {WorkOS} workos - WorkOS instance
 * @returns {Promise<Array<{id: string, workosOrgId: string, title: string, role: string}>>}
 */
export async function getUserOrganizations(req, workos) {
  // Get user claims
  const claims = await getCachedClaims(req, workos);

  if (!claims || !claims.organizations || claims.organizations.length === 0) {
    return [];
  }

  // Get WorkOS org IDs from claims
  const workosOrgIds = claims.organizations.map(org => org.workos_org_id);

  // Fetch corresponding DB organizations
  const organizations = await prisma.organizations.findMany({
    where: {
      workos_org_id: {
        in: workosOrgIds
      }
    },
    select: {
      id: true,
      workos_org_id: true,
      title: true,
      status: true,
      deletedAt: true
    }
  });

  // Merge with role information from claims
  return organizations.filter(org => !isOff(org)).map(org => {
    const claimOrg = claims.organizations.find(
      co => co.workos_org_id === org.workos_org_id
    );

    return {
      id: org.id,
      workosOrgId: org.workos_org_id,
      title: org.title,
      role: claimOrg?.role || 'Member'
    };
  });
}

/**
 * Clear organization cookie (on logout or org access revoked)
 * @param {NextApiResponse} res - Response object
 */
export function clearOrganizationCookie(res) {
  const cookie = serialize(ORG_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/'
  });

  res.setHeader('Set-Cookie', cookie);
}

/**
 * Get full organization context with sub-organizations
 * Used by middleware to build req.orgContext. Null says that there is no such organization; a failure is thrown
 *
 * @param {string} organizationId - DB organization.id
 * @param {string} userId - The person's DB id
 * @returns {Object|null} Full org context with sub-org IDs, `isOff`, and `ofPerson`: every organization that they belong to
 */
export async function getOrganizationContext(organizationId, userId) {
  const organizations = await prisma.organizations.findMany({
    where: { OR: [{ id: organizationId }, ofPerson(userId)] },
    select: {
      id: true,
      workos_org_id: true,
      title: true,
      status: true,
      deletedAt: true,
      info: true
    }
  });
  const organization = organizations.find(({ id }) => id === organizationId);

  if (!organization) {
    return null;
  }

  // Get all sub-organizations for this organization
  const subOrganizations = await prisma.sub_organizations.findMany({
    where: { organizationId: organizationId },
    select: {
      id: true,
      title: true
    },
    orderBy: { id: 'asc' } // the first one stays the first
  });

  const subOrganizationIds = subOrganizations.map(so => so.id);

  return {
    organizationId: organization.id,
    workosOrgId: organization.workos_org_id,
    title: organization.title,
    isOff: isOff(organization),
    ofPerson: organizations.filter((one) => !isOff(one)),
    subOrganizationIds
  };
}
