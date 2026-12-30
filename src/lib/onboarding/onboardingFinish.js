/**
 * The last parts of an onboarding, run once it is done: the starting
 * subscription (one per organisation) and the team invitations (sent once
 * per organisation). The database client and the sign-in provider are
 * passed in, for tests.
 */

import { toAssignableRole } from '../auth/assignableRoles.js';

/**
 * The organisation's starting subscription: the existing one, or a new one
 * for the chosen plan. Never a second one.
 * @returns {Promise<Object|null>}
 */
export async function createStartingSubscription(db, { organizationId, planId, userId, now = Date.now() }) {
  const existing = await db.subscriptions.findUnique({ where: { organizationId } });
  if (existing) return existing;
  const plan = await db.subscription_plans.findUnique({ where: { planId } });
  if (!plan) return null;

  const data = {
    organizationId,
    planId,
    currentPeriodStart: new Date(now),
    currentPeriodEnd: new Date(now + 365 * 24 * 60 * 60 * 1000),
  };
  if (planId === 'professional') {
    data.status = 'trialing';
    data.trialStart = new Date(now);
    data.trialEnd = new Date(now + 14 * 24 * 60 * 60 * 1000);
    data.currentPeriodEnd = data.trialEnd;
  } else {
    data.status = 'active';
  }

  const created = await db.subscriptions.create({ data });
  await db.subscription_history.create({
    data: {
      subscriptionId: created.id,
      eventType: planId === 'professional' ? 'trial_started' : 'created',
      toPlanId: planId,
      toStatus: data.status,
      reason: 'Onboarding',
      changedBy: userId,
    },
  });
  return created;
}

/**
 * Sends the team invitations once per organisation: the organisation is
 * marked before anything is sent, so a retry sends nothing again.
 * At most five; the requested role is never trusted ('owner' falls back to
 * member).
 * @returns {Promise<number>} How many were sent
 */
export async function sendTeamInvitationsOnce({ db, workos, organization, subOrganization, user, workosUserId, workosOrgId, teamInvites }) {
  if (!workosOrgId || !Array.isArray(teamInvites) || teamInvites.length === 0) return 0;
  const current = await db.organizations.findUnique({ where: { id: organization.id } });
  if (current?.info?.invitationsSentAt) return 0;
  await db.organizations.update({
    where: { id: organization.id },
    data: { info: { ...(current?.info || {}), invitationsSentAt: new Date().toISOString() } },
  });

  let sent = 0;
  for (const invite of teamInvites.slice(0, 5)) {
    const email = typeof invite?.email === 'string' ? invite.email.trim() : '';
    if (!email) continue;
    const inviteRole = toAssignableRole(invite.role) || 'member';
    try {
      const invitation = await workos.userManagement.sendInvitation({
        email,
        organizationId: workosOrgId,
        inviterUserId: workosUserId,
        roleSlug: inviteRole,
        expiresInDays: 7,
      });
      await db.user.create({
        data: {
          email,
          firstName: '',
          lastName: '',
          name: email.split('@')[0],
          username: email.split('@')[0],
          password: 'pending_invitation',
          isActive: false,
          sub_organizationId: subOrganization.id,
          info: {
            invitedBy: user.id,
            invitedAt: new Date().toISOString(),
            workos_invitation_id: invitation.id,
            pendingRole: inviteRole,
            invitedToOrganizationId: organization.id,
          },
        },
      });
      sent += 1;
    } catch (inviteError) {
      console.error('Failed to send a team invitation:', inviteError?.message);
    }
  }
  return sent;
}
