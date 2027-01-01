import { createHandler } from '../../../lib/api/createHandler';
import { text } from '../../../lib/api/accepts.js';
import { getCachedClaims, invalidateClaimsCache, warmClaimsCache } from '../../../lib/auth/claimsCache.js';
import { normalizeRole } from '../../../lib/auth/roleNormalization.js';
import { setCurrentOrganization } from '../../../lib/session/organizationSession.js';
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
  accepts: { POST: { body: { organizationId: text('The organization\'s number') } } },
  POST: async (req, res) => {
    const workosUserId = req.cookies.workos_user_id;

    if (!workosUserId) {
      throw new UnauthorizedError('Authentication required');
    }

    const { organizationId } = req.body;

    const claims = await getCachedClaims(req, signInService());

    if (!claims || !claims.organizations || claims.organizations.length === 0) {
      throw new OrganizationAccessDeniedError('No organization memberships found');
    }

    const claimOrg = claims.organizations.find(org => org.orgId === organizationId);

    if (!claimOrg) {
      throw new OrganizationAccessDeniedError(
        'You do not have access to this organization'
      );
    }

    const organization = await prisma.organizations.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        title: true,
        workos_org_id: true,
        status: true,
        deletedAt: true
      }
    });

    if (!organization) {
      throw new ValidationError('Organization not found');
    }

    if (isOff(organization)) {
      throw new OrganizationAccessDeniedError('This organization has been deactivated');
    }

    const works = await workIn(prisma, workosUserId, organizationId);
    if (!works) {
      throw new OrganizationAccessDeniedError('You do not have access to this organization');
    }
    const subOrganization = works.place === null ? null : await prisma.sub_organizations.findUnique({ where: { id: works.place }, select: { id: true, title: true } });

    await setCurrentOrganization(req, res, organizationId, signInService());
    await invalidateClaimsCache(workosUserId);
    await warmClaimsCache(req, signInService());

    return res.status(200).json({
      success: true,
      message: `Switched to ${organization.title}`,
      organization: {
        id: organization.id,
        title: organization.title,
        role: claimOrg.role,
        normalizedRole: normalizeRole(claimOrg.role)
      },
      subOrganization
    });
  }
});
