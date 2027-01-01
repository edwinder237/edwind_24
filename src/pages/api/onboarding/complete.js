import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { optional, text, yesNo } from '../../../lib/api/accepts.js';
import { buildAndCacheClaims } from '../../../lib/auth/claimsManager';
import { getVerifiedUserId } from '../../../lib/auth/sessionIdentity.js';
import { firstCheckout, organizationCookie, toPlan } from '../../../lib/onboarding/onboardingAnswer.js';
import {
  checkCanOnboard,
  completeOnboarding,
  findOwnOnboardingOrganization,
  ProviderUnavailableError
} from '../../../lib/onboarding/onboardingFlow.js';
import { signupStep } from '../../../lib/signup/codeStep.js';
import { signInService } from '../../../lib/auth/signInService.js';
import { answerPaused, NEW_SIGNUPS_PAUSED } from '../../../lib/signup/signupPause.js';
import { TIMES } from '../../../lib/signup/times.js';
import { reasonOf } from '../../../lib/users/newUsers.js';

/**
 * Makes the first organisation of somebody who is signed in without one. When a step fails they can
 * send the same again: it goes on from there (onboardingFlow.js).
 */
export default createHandler({
  scope: 'auth',
  newcomers: true,
  accepts: {
    POST: {
      body: {
        organizationName: text('The name of the organization'),
        isIndividual: optional(yesNo('Whether it is one person')),
        industry: optional(text('The industry')),
        teamSize: optional(text('The size of the team')),
        contactEmail: optional(text('The email address')),
        selectedPlan: optional(text('The plan'))
      }
    }
  },
  POST: signupStep(async (req, res) => {
    const begun = Date.now();
    const workosUserId = getVerifiedUserId(req);

    if (!workosUserId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const { organizationName, isIndividual, industry, teamSize, contactEmail, selectedPlan } = req.body;

    if (!organizationName.trim()) {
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
    await checkCanOnboard(prisma, user, await findOwnOnboardingOrganization(prisma, user));

    // While paused, this route creates nothing, for anyone
    if (NEW_SIGNUPS_PAUSED) return answerPaused(res);

    // An organisation only for a proven address, as at a sign-up. The sign-in service knows
    const workos = signInService();
    const account = await workos.userManagement.getUser(workosUserId).catch((error) => {
      console.error('WorkOS getUser error:', reasonOf(error));
      throw new ProviderUnavailableError();
    });
    if (account.emailVerified !== true) {
      return res.status(403).json({ code: 'EMAIL_NOT_CONFIRMED', error: 'Please confirm your email address first.' });
    }

    const planId = toPlan(selectedPlan);
    const { organization, subOrganization } = await completeOnboarding({
      db: prisma,
      workos,
      user,
      workosUserId,
      input: { organizationName, isIndividual, industry, teamSize, contactEmail, planId },
      reason: 'Onboarding',
      buildClaims: buildAndCacheClaims,
      until: begun + TIMES.lastStep
    });

    const checkoutUrl = await firstCheckout({ organizationId: organization.id, planId, until: begun + TIMES.answer });

    res.setHeader('Set-Cookie', organizationCookie(organization));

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
  })
});
