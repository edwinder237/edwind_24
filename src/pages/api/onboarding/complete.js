import { WorkOS } from '@workos-inc/node';
import { parse, serialize } from 'cookie';
import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { NEW_SIGNUPS_PAUSED, SIGNUPS_PAUSED_MESSAGE } from '../../../lib/signup/signupPause.js';
import { buildAndCacheClaims } from '../../../lib/auth/claimsManager';
import { encrypt } from '../../../lib/crypto/index.js';
import { createCheckoutSession, getPriceIdForPlan } from '../../../lib/stripe/stripeService.js';
import { toAssignableRole } from '../../../lib/auth/assignableRoles';
import {
  findOwnOnboardingOrganization,
  checkCanOnboard,
  checkProviderMemberships,
  completeOnboarding
} from '../../../lib/onboarding/onboardingFlow.js';

let workos;
const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
};

export default createHandler({
  scope: 'auth',
  POST: async (req, res) => {
    const cookies = parse(req.headers.cookie || '');
    const workosUserId = cookies.workos_user_id;

    if (!workosUserId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const {
      organizationName,
      industry,
      teamSize,
      contactEmail,
      selectedPlan,
      teamInvites
    } = req.body || {};

    if (typeof organizationName !== 'string' || !organizationName.trim()) {
      return res.status(400).json({ error: 'Organization name is required' });
    }

    const user = await prisma.user.findUnique({
      where: { workos_user_id: workosUserId }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Only a person who belongs to no organisation (by real membership), or
    // who is finishing their own unfinished onboarding, goes on
    const own = await findOwnOnboardingOrganization(prisma, user);
    await checkCanOnboard(prisma, user, own);

    // While paused, this route creates nothing, for anyone
    if (NEW_SIGNUPS_PAUSED) {
      res.setHeader('Retry-After', '3600');
      return res.status(503).json({ success: false, paused: true, error: SIGNUPS_PAUSED_MESSAGE });
    }

    const workosInstance = getWorkOS();
    await checkProviderMemberships(workosInstance, workosUserId, own);

    // One onboarding at a time; a retry finishes the same organisation
    const { organization, subOrganization, workosOrgId } = await completeOnboarding({
      db: prisma,
      workos: workosInstance,
      user,
      workosUserId,
      input: { organizationName, industry, teamSize, contactEmail, selectedPlan },
      buildClaims: buildAndCacheClaims
    });
    const workosOrg = workosOrgId ? { id: workosOrgId } : null;

    const planId = selectedPlan === 'professional' ? 'professional' : 'essential';
    try {
      const plan = await prisma.subscription_plans.findUnique({
        where: { planId }
      });

      // A retry does not make a second subscription
      const existingSubscription = await prisma.subscriptions.findUnique({ where: { organizationId: organization.id } });
      if (plan && !existingSubscription) {
        const subscriptionData = {
          organizationId: organization.id,
          planId,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
        };

        if (planId === 'professional') {
          subscriptionData.status = 'trialing';
          subscriptionData.trialStart = new Date();
          subscriptionData.trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
          subscriptionData.currentPeriodEnd = subscriptionData.trialEnd;
        } else {
          subscriptionData.status = 'active';
        }

        const createdSubscription = await prisma.subscriptions.create({ data: subscriptionData });

        await prisma.subscription_history.create({
          data: {
            subscriptionId: createdSubscription.id,
            eventType: planId === 'professional' ? 'trial_started' : 'created',
            toPlanId: planId,
            toStatus: subscriptionData.status,
            reason: 'Onboarding',
            changedBy: user.id
          }
        });
      }
    } catch (subscriptionError) {
      console.error('Subscription creation error:', subscriptionError);
    }

    let checkoutUrl = null;
    try {
      const priceId = await getPriceIdForPlan(planId, 'monthly');
      if (priceId) {
        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || `http://localhost:${process.env.PORT || 8081}`;
        const trialDays = planId === 'professional' ? 14 : 0;
        const session = await createCheckoutSession({
          organizationId: organization.id,
          priceId,
          successUrl: `${baseUrl}/api/subscriptions/verify-checkout?session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${baseUrl}/`,
          interval: 'monthly',
          trialDays
        });
        checkoutUrl = session.url;
      }
    } catch (stripeError) {
      console.error('Stripe checkout creation error:', stripeError.message);
    }

    if (teamInvites && Array.isArray(teamInvites) && teamInvites.length > 0 && workosOrg) {
      for (const invite of teamInvites.slice(0, 5)) {
        if (!invite.email || !invite.email.trim()) continue;
        // Never trust the requested role: 'owner' (platform owner) falls back to member
        const inviteRole = toAssignableRole(invite.role) || 'member';
        try {
          const invitation = await workosInstance.userManagement.sendInvitation({
            email: invite.email.trim(),
            organizationId: workosOrg.id,
            inviterUserId: workosUserId,
            roleSlug: inviteRole,
            expiresInDays: 7
          });

          await prisma.user.create({
            data: {
              email: invite.email.trim(),
              firstName: '',
              lastName: '',
              name: invite.email.split('@')[0],
              username: invite.email.split('@')[0],
              password: 'pending_invitation',
              isActive: false,
              sub_organizationId: subOrganization.id,
              info: {
                invitedBy: user.id,
                invitedAt: new Date().toISOString(),
                workos_invitation_id: invitation.id,
                pendingRole: inviteRole,
                invitedToOrganizationId: organization.id
              }
            }
          });
        } catch (inviteError) {
          console.error(`Failed to invite ${invite.email}:`, inviteError.message);
        }
      }
    }

    const ORG_COOKIE_NAME = 'edwind_current_org';
    const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

    const encryptedData = encrypt({
      organizationId: organization.id,
      workosOrgId: organization.workos_org_id,
      title: organization.title,
      setAt: new Date().toISOString()
    });

    const orgCookie = serialize(ORG_COOKIE_NAME, encryptedData, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: COOKIE_MAX_AGE,
      path: '/'
    });

    res.setHeader('Set-Cookie', orgCookie);

    return res.status(200).json({
      success: true,
      organization: {
        id: organization.id,
        title: organization.title,
        workos_org_id: organization.workos_org_id
      },
      subOrganization: {
        id: subOrganization.id,
        title: subOrganization.title
      },
      selectedPlan: planId,
      checkoutUrl
    });
  }
});
