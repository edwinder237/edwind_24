import { createHandler } from '../../../../../lib/api/createHandler';
import { text } from '../../../../../lib/api/accepts.js';
import prisma from '../../../../../lib/prisma';
import { onDatabaseClock } from '../../../../../lib/prisma/databaseClock.js';
import { CHANGED_MEANWHILE, LAST_ADMIN, isOneOf, lowerRoleOf } from '../../../../../lib/organization/organizationPeople.js';
import { CUSTOMER_ASSIGNABLE_ROLES, toAssignableRole, isPlatformOwnerRole } from '../../../../../lib/auth/assignableRoles';
import { findMembershipForOrganization, anyMembershipIsPlatformOwner } from '../../../../../lib/auth/workosMemberships';
import { lowerRole } from '../../../../../lib/auth/policyMap.js';
import { currentRole } from '../../../../../lib/users/signInAccount.js';
import { invitationService } from '../../../../../lib/users/newUsers.js';
import { isAdmin } from '../../../../../lib/auth/roleNormalization.js';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

const UNCLEAR = 'The sign-in service didn\'t say whether the role was changed. This person has the new role here for now. Please look at the list again later.';

export default createHandler({
  scope: 'admin',
  accepts: { PUT: { query: { id: text('The person\'s number') }, body: { role: text('The role') } } },
  PUT: async (req, res) => {
    const { organizationId, workosOrgId } = req.orgContext;
    const { id } = req.query;
    const { role } = req.body;

    // 'owner' is the platform owner role and can never be assigned from here
    const newRole = toAssignableRole(role);
    if (!newRole) {
      return res.status(400).json({
        error: `Invalid role. Valid roles are: ${CUSTOMER_ASSIGNABLE_ROLES.join(', ')}`
      });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id },
      include: {
        organization_memberships: {
          include: { organization: true }
        }
      }
    });

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, targetUser, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    // The platform owner's role is managed in WorkOS only: it cannot be changed here
    if (targetUser.organization_memberships.some(m => isPlatformOwnerRole(m.workos_role))) {
      return res.status(403).json({ error: 'The platform owner role cannot be changed from here' });
    }

    if (!targetUser.workos_user_id) {
      return res.status(400).json({
        error: 'User is not linked to WorkOS. Cannot update role.'
      });
    }

    if (!workosOrgId) {
      return res.status(400).json({
        error: 'Organization is not linked to WorkOS. Please contact support.'
      });
    }

    const workosInstance = invitationService(); // the one with a time limit

    let memberships;
    try {
      const response = await workosInstance.userManagement.listOrganizationMemberships({
        userId: targetUser.workos_user_id,
        limit: 100
      });
      memberships = response.data || [];
    } catch (err) {
      logFailure('Error fetching WorkOS memberships:', err, req);
      return res.status(500).json({
        error: 'The role could not be changed. Try again in a few minutes.'
      });
    }

    // Same rule as above, checked against the live WorkOS list rather than the cached copy
    if (anyMembershipIsPlatformOwner(memberships)) {
      return res.status(403).json({ error: 'The platform owner role cannot be changed from here' });
    }

    // Only the membership in the caller's organization is changed
    const membershipToUpdate = findMembershipForOrganization(memberships, workosOrgId);

    if (!membershipToUpdate) {
      return res.status(400).json({
        error: 'User is not a member of this organization in WorkOS'
      });
    }

    // A role that may do less counts here first, as somebody who is switched off. More comes from the service first
    const lowered = isAdmin(newRole) ? { putBack: async () => true, confirm: async () => {} } : await lowerRoleOf(prisma, targetUser.id, organizationId, newRole);
    if (!lowered) return res.status(409).json({ error: LAST_ADMIN });
    let isLowered = false;
    try {
      await workosInstance.userManagement.updateOrganizationMembership(membershipToUpdate.id, { roleSlug: newRole });
    } catch (workosError) {
      logFailure('WorkOS role update error:', workosError, req);
      if (!isAdmin(newRole)) {
        // The service can have changed it although it answered with an error. Less counts until it says otherwise
        let roleThere;
        try {
          roleThere = await currentRole(workosInstance, membershipToUpdate.id);
        } catch (error) {
          logFailure('The role could not be looked up after a change that failed:', error, req);
          await lowered.confirm();
          return res.status(500).json({ error: UNCLEAR });
        }
        isLowered = roleThere === null || lowerRole(roleThere, newRole) === roleThere;
      }
      if (!isLowered) {
        return res.status(500).json({
          error: await lowered.putBack() ? 'The role could not be changed. Try again in a few minutes.' : CHANGED_MEANWHILE
        });
      }
    }
    await lowered.confirm();
    const before = targetUser.organization_memberships.find((one) => one.organizationId === organizationId);
    if (isAdmin(newRole) && before) {
      // Unless somebody gave them another role meanwhile: that moves the time, once before the service is asked and once after
      const now = await onDatabaseClock(prisma);
      await prisma.organization_memberships.updateMany({
        where: { id: before.id, cached_at: before.cached_at },
        data: { workos_role: newRole, cached_at: now, updatedAt: now }
      });
    }

    return res.status(200).json({
      success: true,
      message: `Role updated to ${newRole}`,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        role: newRole
      }
    });
  }
});
