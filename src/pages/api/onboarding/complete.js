import { parse, serialize } from 'cookie';
import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { answerPaused, NEW_SIGNUPS_PAUSED } from '../../../lib/signup/signupPause.js';
import { buildAndCacheClaims } from '../../../lib/auth/claimsManager';
import { encrypt } from '../../../lib/crypto/index.js';
import { createCheckoutSession, getPriceIdForPlan } from '../../../lib/stripe/stripeService.js';
import { signInService } from '../../../lib/signup/provenAddress.js';
import { invitationService, reasonOf } from '../../../lib/users/newUsers.js';
import { createStartingSubscription, sendTeamInvitationsOnce } from '../../../lib/onboarding/onboardingFinish.js';
import {
  findOwnOnboardingOrganization,
  checkCanOnboard,
  checkProviderMemberships,
  completeOnboarding,
  ProviderUnavailableError
} from '../../../lib/onboarding/onboardingFlow.js';

export default createHandler({
  scope: 'auth',
  newcomers: true,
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
    if (NEW_SIGNUPS_PAUSED) return answerPaused(res);

    // An organisation only for a proven address, as at a sign-up. The sign-in service knows
    const workosInstance = signInService();
    const account = await workosInstance.userManagement.getUser(workosUserId).catch((error) => {
      console.error('WorkOS getUser error:', reasonOf(error));
      throw new ProviderUnavailableError();
    });
    if (account.emailVerified !== true) {
      return res.status(403).json({ code: 'EMAIL_NOT_CONFIRMED', error: 'Please confirm your email address first.' });
    }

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

    const planId = selectedPlan === 'professional' ? 'professional' : 'essential';
    try {
      // One subscription per organisation, also on a retry
      await createStartingSubscription(prisma, { organizationId: organization.id, planId, userId: user.id });
    } catch (subscriptionError) {
      console.error('Subscription creation error:', reasonOf(subscriptionError));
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
      console.error('Stripe checkout creation error:', reasonOf(stripeError));
    }

    // Team invitations, sent once per organisation
    try {
      await sendTeamInvitationsOnce({
        db: prisma,
        workos: invitationService(),
        organization,
        subOrganization,
        user,
        workosUserId,
        workosOrgId,
        teamInvites
      });
    } catch (inviteError) {
      console.error('Team invitations error:', reasonOf(inviteError));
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
