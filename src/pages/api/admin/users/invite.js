import { createHandler } from '../../../../lib/api/createHandler';
import { id, optional, text } from '../../../../lib/api/accepts.js';
import prisma from '../../../../lib/prisma';
import { CUSTOMER_ASSIGNABLE_ROLES, toAssignableRole } from '../../../../lib/auth/assignableRoles';
import { subOrganizationForNew } from '../../../../lib/prisma/tenancy.js';
import { findByAddress, toAddress } from '../../../../lib/users/addresses.js';
import { InvitationNotSent, invitationService, invitePerson, isTaken, reasonOf } from '../../../../lib/users/newUsers.js';
import { OFF_BY_PLATFORM, isOffByPlatform } from '../../../../lib/users/signInRecord.js';

// The one answer for an invitation that can't be made. It says no more, because the reason can be
// an account with another customer.
const NOT_POSSIBLE = 'The invitation could not be sent. Check the email address and the role.';
/** Two clicks send one invitation */
const AGAIN_AFTER_MS = 60000;

export default createHandler({
  scope: 'admin',
  accepts: {
    POST: {
      body: {
        email: text('The email address'),
        firstName: optional(text('The first name'), { empty: '' }),
        lastName: optional(text('The last name'), { empty: '' }),
        role: optional(text('The role'), { empty: '' }), // and is refused below: only who sends none at all gets "member"
        sub_organizationId: optional(id('The sub-organization\'s number')),
        appRoleId: optional(id('The number of the role in the app'))
      }
    }
  },
  POST: async (req, res) => {
    const { organizationId, subOrganizationIds, workosOrgId, userId: workosUserId } = req.orgContext;

    const currentUser = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId },
      select: { id: true }
    });

    const { firstName, lastName, role: requestedRole = 'member', sub_organizationId, appRoleId } = req.body;
    const givenEmail = req.body.email.trim();
    const email = toAddress(givenEmail);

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
    } else {
      finalSubOrgId = subOrganizationForNew(req.orgContext);
    }

    if (!finalSubOrgId) {
      return res.status(400).json({ error: 'No sub-organization available for this organization' });
    }

    if (appRoleId && !await prisma.system_roles.findFirst({ where: { id: appRoleId, isActive: true }, select: { id: true } })) {
      return res.status(400).json({ error: 'This role is not available. Choose another one.' });
    }

    // Last, so that no other refusal tells a known address from an unknown one
    const existingUser = await findByAddress(prisma, givenEmail, {
      select: {
        id: true, email: true, isActive: true, info: true, workos_user_id: true, updatedAt: true, sub_organizationId: true,
        organization_memberships: { where: { organizationId }, select: { id: true } }
      }
    });
    if (existingUser) {
      const isOwn = subOrganizationIds.includes(existingUser.sub_organizationId);
      if (!isOwn && existingUser.organization_memberships.length === 0) return res.status(400).json({ error: NOT_POSSIBLE });
      if (!isOwn || existingUser.workos_user_id) return res.status(400).json({ error: 'A user with this email already exists' });
      // Somebody who never signed in gets a new invitation in place of the last one
      if (isOffByPlatform(existingUser)) return res.status(400).json({ error: OFF_BY_PLATFORM });
      if (existingUser.info?.switchedOffAt) return res.status(400).json({ error: 'This person is switched off. Switch them on first.' });
      if (Date.now() - Date.parse(existingUser.info?.invitedAt) < AGAIN_AFTER_MS) {
        return res.status(400).json({ error: 'An invitation has just been sent to this person. Wait a minute to send it again.' });
      }
    }

    const workosInstance = invitationService();
    let invited;
    try {
      invited = await invitePerson({
        db: prisma, workos: workosInstance, email, record: existingUser, firstName: firstName || '', lastName: lastName || '', role, appRoleId,
        organizationId, workosOrgId, subOrganizationId: existingUser ? sub_organizationId : finalSubOrgId, invitedBy: currentUser?.id, workosUserId
      });
    } catch (error) {
      // Somebody invited or changed the same person at the same moment
      if (isTaken(error, 'email')) return res.status(400).json({ error: NOT_POSSIBLE });
      if (error?.code === 'P2025') return res.status(409).json({ error: 'This person was changed at the same moment. Try again.' });
      if (!(error instanceof InvitationNotSent)) throw error;

      console.error('WorkOS invitation error:', reasonOf(error.cause));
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
