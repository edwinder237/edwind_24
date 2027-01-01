/**
 * Platform scope: lets only platform admins through to a route.
 *
 * Used by createHandler({ scope: 'platform' }) for the owner console
 * (the routes under /api/internal). The rule itself lives in
 * lib/auth/platformAdmins.js; this file gives it the database.
 *
 * A route behind this scope finds the caller in `req.platformAdmin`:
 *   { userId: <verified account id>, accountId: <the account's id in the database> }
 */

import prisma from '../prisma.js';
import { endSessionAtService } from '../signup/provenAddress.js';
import { createPlatformScope } from '../auth/platformAdmins.js';
import { organizationsOf } from '../organization/organizationsOf.js';

export const withPlatformScope = createPlatformScope({
  endAtService: endSessionAtService,
  findAccount: async (userId) => {
    const account = await prisma.user.findUnique({
      where: { workos_user_id: userId },
      select: { id: true, isActive: true, info: true }
    });
    return account && { ...account, organizations: await organizationsOf(prisma, account.id) };
  }
});

/**
 * True if the calling platform admin belongs to the given organization.
 * For the checks that stop an admin from deactivating or deleting their own organization.
 *
 * @param {Object} req - A request that passed the platform scope
 * @param {string} organizationId
 * @returns {Promise<boolean>}
 */
export async function isOwnOrganization(req, organizationId) {
  const accountId = req.platformAdmin ? req.platformAdmin.accountId : null;
  if (!accountId || typeof organizationId !== 'string' || organizationId === '') {
    return false;
  }

  const membership = await prisma.organization_memberships.findFirst({
    where: { userId: accountId, organizationId },
    select: { id: true }
  });
  return Boolean(membership);
}
