/**
 * PUT  /api/internal/organizations/[id]/users/[userId] — Edit user (Owner only)
 * DELETE /api/internal/organizations/[id]/users/[userId] — Hard delete user (Owner only)
 */

import { createHandler } from '../../../../../../lib/api/createHandler';
import { asksToDeactivate } from '../../../../../../lib/auth/platformAdmins.js';
import prisma from '../../../../../../lib/prisma';
import { invitationService } from '../../../../../../lib/users/newUsers.js';
import { revokeInvitationOf, switchedOff, switchedOn } from '../../../../../../lib/users/signInRecord.js';
import { WorkOS } from '@workos-inc/node';
import { logFailure } from '../../../../../../lib/errors/errorLog.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

/**
 * Revoke all WorkOS sessions for a user (non-blocking on failure)
 */
async function revokeUserSessions(workosUserId) {
  if (!workosUserId) return;

  try {
    if (typeof workos.userManagement.listSessions !== 'function') return;

    const sessionsResponse = await workos.userManagement.listSessions({
      userId: workosUserId
    });

    const sessions = sessionsResponse.data || [];
    for (const session of sessions) {
      try {
        await workos.userManagement.revokeSession(session.id);
      } catch (revokeError) {
        logFailure('   Failed to revoke session:', revokeError);
      }
    }
  } catch (error) {
    logFailure('Error revoking user sessions:', error);
  }
}

// ── PUT — Edit user fields ──
async function handlePut(req, res) {
  const { id: orgId, userId } = req.query;
  const { firstName, lastName, isActive, sub_organizationId } = req.body;

  // Prevent a platform admin from deactivating themselves
  if (asksToDeactivate(isActive) && userId === req.platformAdmin.accountId) {
    return res.status(400).json({ error: 'Cannot deactivate yourself' });
  }

  // Verify user belongs to this org (via membership or sub-org)
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      workos_user_id: true,
      email: true,
      isActive: true,
      info: true,
      sub_organization: {
        select: { organizationId: true, organization: { select: { workos_org_id: true } } }
      },
      organization_memberships: {
        select: { organizationId: true }
      }
    }
  });

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const belongsToOrg =
    user.organization_memberships.some(m => m.organizationId === orgId) ||
    user.sub_organization?.organizationId === orgId;

  if (!belongsToOrg) {
    return res.status(400).json({ error: 'User does not belong to this organization' });
  }

  // Build update data
  const updateData = {};
  if (firstName !== undefined) updateData.firstName = firstName;
  if (lastName !== undefined) updateData.lastName = lastName;
  if (firstName !== undefined || lastName !== undefined) {
    updateData.name = `${firstName ?? ''} ${lastName ?? ''}`.trim();
  }
  if (isActive !== undefined) updateData.isActive = isActive;
  // The form sends this with every save, so only a change from on to off switches somebody off
  const isSwitchedOff = isActive === false && user.isActive === true;
  if (isActive === true) Object.assign(updateData, switchedOn(user));
  if (isSwitchedOff) Object.assign(updateData, switchedOff(user));
  if (sub_organizationId !== undefined) {
    updateData.sub_organizationId = sub_organizationId || null;
  }

  // If deactivating, revoke sessions
  if (isSwitchedOff && user.workos_user_id) {
    await revokeUserSessions(user.workos_user_id);
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: updateData,
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      isActive: true,
      sub_organization: { select: { id: true, title: true } }
    }
  });
  if (isSwitchedOff) await revokeInvitationOf(invitationService(), user, user.sub_organization?.organization?.workos_org_id);

  return res.status(200).json({ success: true, user: updated });
}

// ── DELETE — Hard delete user from WorkOS + DB ──
async function handleDelete(req, res) {
  const { id: orgId, userId } = req.query;

  // Prevent a platform admin from deleting themselves
  if (userId === req.platformAdmin.accountId) {
    return res.status(400).json({ error: 'Cannot delete yourself' });
  }

  // Fetch user details
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      workos_user_id: true,
      sub_organization: {
        select: { organizationId: true }
      },
      organization_memberships: {
        select: { organizationId: true }
      }
    }
  });

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  // Verify user belongs to this org
  const belongsToOrg =
    user.organization_memberships.some(m => m.organizationId === orgId) ||
    user.sub_organization?.organizationId === orgId;

  if (!belongsToOrg) {
    return res.status(400).json({ error: 'User does not belong to this organization' });
  }

  // 1. Resolve WorkOS user ID (fall back to email lookup if not in DB)
  let workosUserId = user.workos_user_id;
  if (!workosUserId && user.email) {
    try {
      const workosUsers = await workos.userManagement.listUsers({ email: user.email });
      const match = workosUsers.data?.[0];
      if (match) {
        workosUserId = match.id;
      }
    } catch (lookupError) {
      logFailure('WorkOS user lookup by email failed:', lookupError, req);
    }
  }

  // 2. Revoke WorkOS sessions + delete from WorkOS
  if (workosUserId) {
    await revokeUserSessions(workosUserId);

    try {
      await workos.userManagement.deleteUser(workosUserId);
    } catch (deleteError) {
      logFailure('Failed to delete WorkOS user:', deleteError, req);
    }
  }

  // 3. Delete user from DB (cascade handles related records)
  await prisma.user.delete({ where: { id: userId } });

  return res.status(200).json({
    success: true,
    message: `User "${user.name || user.email}" permanently deleted`,
    deleted: { id: user.id, email: user.email }
  });
}

export default createHandler({
  scope: 'platform',
  PUT: handlePut,
  DELETE: handleDelete
});
