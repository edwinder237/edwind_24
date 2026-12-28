import { WorkOS } from '@workos-inc/node';
import { createHandler } from '../../../../../lib/api/createHandler';
import prisma from '../../../../../lib/prisma';
import { CUSTOMER_ASSIGNABLE_ROLES, toAssignableRole, isPlatformOwnerRole } from '../../../../../lib/auth/assignableRoles';

let workos;
const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
};

export default createHandler({
  scope: 'admin',
  PUT: async (req, res) => {
    const { subOrganizationIds } = req.orgContext;
    const { id } = req.query;
    const { role } = req.body;

    if (!role) {
      return res.status(400).json({ error: 'Role is required' });
    }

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

    if (!subOrganizationIds.includes(targetUser.sub_organizationId)) {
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

    const workosInstance = getWorkOS();

    let membershipToUpdate = null;
    try {
      const memberships = await workosInstance.userManagement.listOrganizationMemberships({
        userId: targetUser.workos_user_id
      });
      if (memberships.data?.length > 0) {
        membershipToUpdate = memberships.data[0];
      }
    } catch (err) {
      console.error('Error fetching WorkOS memberships:', err);
      return res.status(500).json({
        error: 'Failed to fetch user memberships from WorkOS'
      });
    }

    if (!membershipToUpdate) {
      return res.status(400).json({
        error: 'User does not have any organization memberships in WorkOS'
      });
    }

    try {
      await workosInstance.userManagement.updateOrganizationMembership(
        membershipToUpdate.id,
        { roleSlug: newRole }
      );
    } catch (workosError) {
      console.error('WorkOS role update error:', workosError);
      return res.status(500).json({
        error: 'Failed to update role in WorkOS',
        details: workosError.message
      });
    }

    if (targetUser.organization_memberships.length > 0) {
      await prisma.organization_memberships.updateMany({
        where: { userId: targetUser.id },
        data: {
          workos_role: newRole,
          cached_at: new Date()
        }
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
