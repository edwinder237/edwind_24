/**
 * PUT  /api/internal/organizations/[id]/users/[userId] — Edit user (Owner only)
 * DELETE /api/internal/organizations/[id]/users/[userId] — Delete user, or only end their membership here (Owner only)
 */

import { createHandler } from '../../../../../../lib/api/createHandler';
import { asksToDeactivate } from '../../../../../../lib/auth/platformAdmins.js';
import prisma from '../../../../../../lib/prisma';
import { invitationService } from '../../../../../../lib/users/newUsers.js';
import { isInvited, isOffByPlatform, revokeInvitationOf, switchedOff, switchedOn } from '../../../../../../lib/users/signInRecord.js';
import { WorkOS } from '@workos-inc/node';
import { logFailure } from '../../../../../../lib/errors/errorLog.js';
import { invalidateClaimsCache } from '../../../../../../lib/auth/claimsCache.js';
import { accountOf, deleteAccount, endMembership } from '../../../../../../lib/users/signInAccount.js';
import { MEMBERSHIPS, leaveOrganization, whenRemoved } from '../../../../../../lib/organization/organizationPeople.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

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
  // "Off" counts, also when an organization had switched them off. The form sends it with every save too:
  // who is only invited stays invited, and an earlier note stays as it is
  const isSwitchedOff = isActive === false && !isInvited(user) && !isOffByPlatform(user);
  if (isActive === true) Object.assign(updateData, switchedOn(user));
  if (isSwitchedOff) Object.assign(updateData, switchedOff(user, { byPlatform: true }));
  if (sub_organizationId !== undefined) {
    updateData.sub_organizationId = sub_organizationId || null;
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

// ── DELETE — Delete a user, or end their membership here when they also belong to another organization ──
const REFUSED = { error: 'A platform admin cannot be deleted here' };
const UNREACHABLE = { error: 'The sign-in service could not be reached. Nothing was deleted, please try again.' };
const CHANGED = { error: 'This person no longer belongs to another organization. Please look at the page again.' };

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
      organization_memberships: MEMBERSHIPS
    }
  });

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  // Verify user belongs to this org
  const belongsToOrg =
    user.organization_memberships.some(m => m.organization.id === orgId) ||
    user.sub_organization?.organizationId === orgId;

  if (!belongsToOrg) {
    return res.status(400).json({ error: 'User does not belong to this organization' });
  }

  // 1. Resolve WorkOS user ID (fall back to email lookup if not in DB)
  let workosUserId;
  try {
    workosUserId = await accountOf(workos, user);
  } catch (lookupError) {
    logFailure('WorkOS user lookup by email failed:', lookupError, req);
    return res.status(502).json(UNREACHABLE);
  }

  const what = whenRemoved({ ...user, workos_user_id: workosUserId }, orgId);
  if (what === 'refused') {
    return res.status(400).json(REFUSED);
  }

  // 2. Who also belongs to another organization only leaves this one
  if (what === 'leaves') {
    const organization = await prisma.organizations.findUnique({ where: { id: orgId }, select: { workos_org_id: true } });
    let endedIds;
    try {
      endedIds = await endMembership(workos, workosUserId, organization?.workos_org_id);
    } catch (membershipError) {
      logFailure('Failed to end WorkOS membership:', membershipError, req);
      return res.status(502).json(UNREACHABLE);
    }
    const hasLeft = await leaveOrganization(prisma, userId, orgId, { onlyIfElsewhere: true, endedIds });
    if (!hasLeft) {
      return res.status(409).json(CHANGED);
    }
    if (workosUserId) await invalidateClaimsCache(workosUserId);
    return res.status(200).json({
      success: true,
      message: `User "${user.name || user.email}" removed from this organization`,
      removed: { id: user.id, email: user.email }
    });
  }

  // The window said that the account stays, and that is no longer so
  if (req.query.keepsAccount === 'true') {
    return res.status(409).json(CHANGED);
  }

  // 3. Delete from WorkOS
  try {
    await deleteAccount(workos, workosUserId);
  } catch (deleteError) {
    logFailure('Failed to delete WorkOS user:', deleteError, req);
    return res.status(502).json(UNREACHABLE);
  }

  // 4. Delete user from DB (cascade handles related records)
  await prisma.user.deleteMany({ where: { id: userId } });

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
