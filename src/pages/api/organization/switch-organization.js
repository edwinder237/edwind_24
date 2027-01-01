import { createHandler } from '../../../lib/api/createHandler';
import { id, optional } from '../../../lib/api/accepts.js';
import { getCachedClaims, invalidateClaimsCache, warmClaimsCache } from '../../../lib/auth/claimsCache.js';
import { withSubOrganizations } from '../../../lib/auth/claimsBuilder.js';
import { normalizeRole } from '../../../lib/auth/roleNormalization.js';
import {
  UnauthorizedError,
  OrganizationAccessDeniedError,
  ValidationError,
} from '../../../lib/errors/index.js';
import { workIn } from '../../../lib/organization/organizationPeople.js';
import { isOff } from '../../../lib/organization/organizationState.js';
import prisma from '../../../lib/prisma.js';
import { signInService } from '../../../lib/auth/signInService.js';

export default createHandler({
  scope: 'auth',
  switching: true,
  accepts: {
    POST: {
      body: {
        subOrganizationId: optional(id('The sub-organization\'s number')),
        organizationId: optional(id('The sub-organization\'s number')) // the same, by its older name
      }
    }
  },
  POST: async (req, res) => {
    const workosUserId = req.cookies.workos_user_id;

    if (!workosUserId) {
      throw new UnauthorizedError('Authentication required');
    }

    const subOrgId = req.body.subOrganizationId ?? req.body.organizationId;

    if (!subOrgId) {
      throw new ValidationError('The sub-organization\'s number is missing');
    }

    const claims = await withSubOrganizations(await getCachedClaims(req, signInService()));

    if (!claims || !claims.organizations || claims.organizations.length === 0) {
      throw new OrganizationAccessDeniedError('No organization memberships found');
    }

    const subOrgAccessMap = new Map();
    for (const org of claims.organizations) {
      if (org.sub_organizations && org.sub_organizations.length > 0) {
        for (const soid of org.sub_organizations) {
          subOrgAccessMap.set(soid, {
            orgId: org.orgId,
            role: org.role
          });
        }
      }
    }

    if (!subOrgAccessMap.has(subOrgId)) {
      throw new OrganizationAccessDeniedError(
        'You do not have access to this sub-organization'
      );
    }

    const accessInfo = subOrgAccessMap.get(subOrgId);

    const subOrg = await prisma.sub_organizations.findUnique({
      where: { id: subOrgId },
      include: {
        organization: {
          select: {
            id: true,
            title: true,
            status: true,
            deletedAt: true
          }
        }
      }
    });

    if (!subOrg) {
      throw new ValidationError('Sub-organization not found');
    }

    if (isOff(subOrg.organization)) {
      throw new OrganizationAccessDeniedError('This organization has been deactivated');
    }

    if (!await workIn(prisma, workosUserId, subOrg.organization.id, subOrgId)) {
      throw new OrganizationAccessDeniedError('You do not have access to this sub-organization');
    }

    await invalidateClaimsCache(workosUserId);
    await warmClaimsCache(req, signInService());

    return res.status(200).json({
      success: true,
      message: `Switched to ${subOrg.title}`,
      subOrganization: {
        id: subOrg.id,
        title: subOrg.title,
        organizationId: subOrg.organization.id,
        organizationTitle: subOrg.organization.title,
        role: accessInfo.role,
        normalizedRole: normalizeRole(accessInfo.role)
      }
    });
  }
});
