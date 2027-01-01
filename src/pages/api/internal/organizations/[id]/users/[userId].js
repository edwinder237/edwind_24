/**
 * PUT  /api/internal/organizations/[id]/users/[userId] — Edit user (Owner only)
 * DELETE /api/internal/organizations/[id]/users/[userId] — Delete user, or only end their membership here (Owner only)
 */

import { createHandler } from '../../../../../../lib/api/createHandler';
import { STAYS, id, oneOf, optional, text, yesNo } from '../../../../../../lib/api/accepts.js';
import { asksToDeactivate } from '../../../../../../lib/auth/platformAdmins.js';
import prisma from '../../../../../../lib/prisma';
import { invitationService } from '../../../../../../lib/users/newUsers.js';
import { isOffByPlatform, revokeInvitationOf, switchedOff, switchedOn } from '../../../../../../lib/users/signInRecord.js';
import { logFailure } from '../../../../../../lib/errors/errorLog.js';
import { invalidateClaimsCache } from '../../../../../../lib/auth/claimsCache.js';
import { accountOf, deleteAccount, endMembership } from '../../../../../../lib/users/signInAccount.js';
import { MEMBERSHIPS, PLACED, leaveOrganization, whenRemoved } from '../../../../../../lib/organization/organizationPeople.js';
import { movedTo } from '../../../../../../lib/organization/personPlace.js';
import { signInService } from '../../../../../../lib/auth/signInService.js';

const query = { id: text('The organization\'s number'), userId: text('The person\'s number') };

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
      firstName: true,
      lastName: true,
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
    const { firstName: first, lastName: last } = { ...user, ...updateData }; // one of the two may not be sent
    updateData.name = `${first ?? ''} ${last ?? ''}`.trim();
  }
  if (isActive !== undefined) updateData.isActive = isActive;
  const changed = await prisma.$transaction(async (tx) => {
    // The person is held first: their info holds more than what this page changes
    await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
    const person = await tx.user.findUnique({ where: { id: userId }, select: { isActive: true, ...PLACED } });
    if (!person) return null; // deleted meanwhile
    // Sent only when the switch was changed. "Off" counts, also for somebody who was off already or is only
    // invited: from then on only the owner console switches them on. An earlier note stays as it is
    const isOff = isActive === false && !isOffByPlatform(person);
    if (isActive === true) Object.assign(updateData, switchedOn(person));
    if (isOff) Object.assign(updateData, switchedOff(person, { byPlatform: true }));
    const place = sub_organizationId || null;
    if (sub_organizationId !== undefined && place !== person.sub_organizationId) {
      const chosen = place === null ? null : await tx.sub_organizations.findUnique({ where: { id: place }, select: { organizationId: true } });
      if (place !== null && chosen?.organizationId !== orgId) return { isElsewhere: true };
      Object.assign(updateData, movedTo(person, { place, organizationId: orgId }, updateData.info));
    }
    return {
      isSwitchedOff: isOff,
      updated: await tx.user.update({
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
      })
    };
  });
  if (!changed) return res.status(404).json({ error: 'User not found' });
  if (changed.isElsewhere) return res.status(400).json({ error: 'That sub-organization isn\'t one of this organization. Please choose another one.' });
  const { updated, isSwitchedOff } = changed;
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
    workosUserId = await accountOf(signInService(), user);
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
      endedIds = await endMembership(signInService(), workosUserId, organization?.workos_org_id);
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
  if (req.query.keepsAccount) {
    return res.status(409).json(CHANGED);
  }

  // 3. Delete from WorkOS
  try {
    await deleteAccount(signInService(), workosUserId);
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
  accepts: {
    PUT: {
      query,
      body: {
        firstName: optional(text('The first name'), { empty: '' }),
        lastName: optional(text('The last name'), { empty: '' }),
        isActive: optional(oneOf('Whether the person is on', [true, false]), { empty: STAYS }), // a word switches nobody off
        sub_organizationId: optional(id('The sub-organization\'s number')) // none: not placed anywhere
      }
    },
    DELETE: { query: { ...query, keepsAccount: optional(yesNo('Whether the account stays')) } }
  },
  PUT: handlePut,
  DELETE: handleDelete
});
