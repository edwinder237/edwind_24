import { WorkOS } from '@workos-inc/node';
import { createHandler } from '../../../../lib/api/createHandler';
import prisma from '../../../../lib/prisma';
import { CUSTOMER_ASSIGNABLE_ROLES, toAssignableRole } from '../../../../lib/auth/assignableRoles';
import { toRecordId } from '../../../../lib/prisma/tenancy.js';
import { InvitationNotSent, invitePerson, isTaken } from '../../../../lib/users/newUsers.js';

// The one answer for an invitation that can't be made. It says no more, because the reason can be
// an account with another customer.
const NOT_POSSIBLE = 'The invitation could not be sent. Check the email address and the role.';

let workos;
const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
};

export default createHandler({
  scope: 'admin',
  POST: async (req, res) => {
    const { organizationId, subOrganizationIds, workosOrgId, userId: workosUserId } = req.orgContext;

    const currentUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId },
      select: { id: true }
    });

    const { firstName, lastName, role: requestedRole = 'member', sub_organizationId, appRoleId } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    // 'owner' is the platform owner role and can never be granted by invitation
    const role = toAssignableRole(requestedRole);
    if (!role) {
      return res.status(400).json({
        error: `Invalid role. Valid roles are: ${CUSTOMER_ASSIGNABLE_ROLES.join(', ')}`
      });
    }

    if (!workosOrgId) {
      return res.status(400).json({
        error: 'Organization is not linked to WorkOS. Please contact support.'
      });
    }

    // Checked before the invitation goes out: an email can't be taken back
    let finalSubOrgId = null;

    if (sub_organizationId) {
      if (!subOrganizationIds.includes(sub_organizationId)) {
        return res.status(400).json({ error: 'Sub-organization does not belong to your organization' });
      }
      const subOrg = await prisma.sub_organizations.findUnique({
        where: { id: sub_organizationId }
      });
      if (!subOrg) {
        return res.status(400).json({ error: 'Sub-organization not found' });
      }
      finalSubOrgId = sub_organizationId;
    } else if (subOrganizationIds.length > 0) {
      finalSubOrgId = subOrganizationIds[0];
    }

    if (!finalSubOrgId) {
      return res.status(400).json({ error: 'No sub-organization available for this organization' });
    }

    const roleId = appRoleId ? toRecordId(appRoleId) : null;
    if (appRoleId && !(roleId && await prisma.system_roles.findFirst({ where: { id: roleId, isActive: true }, select: { id: true } }))) {
      return res.status(400).json({ error: 'This role is not available. Choose another one.' });
    }

    // Last, so that no other refusal tells a known address from an unknown one
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { sub_organizationId: true, organization_memberships: { where: { organizationId }, select: { id: true } } }
    });
    if (existingUser) {
      const isOwn = subOrganizationIds.includes(existingUser.sub_organizationId) || existingUser.organization_memberships.length > 0;
      return res.status(400).json({ error: isOwn ? 'A user with this email already exists' : NOT_POSSIBLE });
    }

    const workosInstance = getWorkOS();
    let invited;
    try {
      invited = await invitePerson({
        db: prisma, workos: workosInstance, email, firstName: firstName || '', lastName: lastName || '', role, appRoleId: roleId,
        organizationId, workosOrgId, subOrganizationId: finalSubOrgId, invitedBy: currentUser?.id, workosUserId
      });
    } catch (error) {
      // Somebody invited the same person at the same moment
      if (isTaken(error, 'email')) return res.status(400).json({ error: NOT_POSSIBLE });
      if (!(error instanceof InvitationNotSent)) throw error;

      console.error('WorkOS invitation error:', error.cause);
      const { status, code, rawData } = error.cause;
      if ((rawData?.code ?? code) === 'organization_not_found') {
        return res.status(400).json({ error: 'Organization not found in WorkOS. Please contact support.' });
      }
      if (![400, 409, 422].includes(status)) {
        return res.status(500).json({ error: 'The invitation could not be sent. Try again in a few minutes.' });
      }
      const pending = await workosInstance.userManagement.listInvitations({ email, organizationId: workosOrgId })
        .then(({ data }) => data.some((invitation) => invitation.state === 'pending'), () => false);
      return res.status(400).json({
        error: pending ? 'An invitation has already been sent to this email. Check pending invitations or wait for it to expire.' : NOT_POSSIBLE
      });
    }
    const { user: pendingUser, invitation } = invited;

    return res.status(200).json({
      success: true,
      message: `Invitation sent to ${email}`,
      invitation: {
        id: invitation.id,
        email: invitation.email,
        expiresAt: invitation.expiresAt,
        state: invitation.state
      },
      user: {
        id: pendingUser.id,
        email: pendingUser.email,
        isActive: pendingUser.isActive
      }
    });
  }
});
