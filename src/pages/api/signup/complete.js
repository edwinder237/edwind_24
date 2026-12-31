import { serialize } from 'cookie';
import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { buildAndCacheClaims } from '../../../lib/auth/claimsManager';
import { encrypt } from '../../../lib/crypto/index.js';
import { createCheckoutSession, getPriceIdForPlan } from '../../../lib/stripe/stripeService.js';
import { appendSetCookie, buildSessionCookie, buildClearLegacyCookies } from '../../../lib/auth/sessionIdentity.js';
import { createUser, hasRecord, invitationService, inviteTeam, reasonOf } from '../../../lib/users/newUsers.js';
import { isPausedFor, signupStep } from '../../../lib/signup/codeStep.js';
import { endSession, isProven, signInService } from '../../../lib/signup/emailCode.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { clearSignupPass, heldSignupPass, readSignupPass } from '../../../lib/signup/signupPass.js';

/**
 * The last step of a sign-up: sets the password and creates the record and the organisation. Only for
 * an address that was proven with a code (signup/code, signup/confirm). When a step fails the pass
 * stays, so the person can try again without a new code.
 */
const NOT_CONFIRMED = [403, { code: 'EMAIL_NOT_CONFIRMED', error: 'Please confirm your email address first.' }];
const HAS_ACCOUNT = [409, { error: 'There already is an account or an invitation for this email address. Please sign in, or use the link in your invitation.' }];

/** The sign-up can't go on with the pass of this browser: that ends, and the session in it */
async function refuse(req, res, [status, answer]) {
  const held = heldSignupPass(req);
  if (held?.userId) {
    await endSession(signInService(), held.sessionId);
    appendSetCookie(res, [clearSignupPass()]);
  }
  return res.status(status).json(answer);
}

export default createHandler({
  scope: 'public',
  POST: signupStep(async (req, res) => {
    // New sign-ups paused: answer before reading or creating anything
    if (await isPausedFor(req)) return answerPaused(res);

    const {
      firstName,
      lastName,
      email,
      password,
      selectedPlan,
      isIndividual,
      organizationName,
      industry,
      teamSize,
      contactEmail,
      teamInvites
    } = req.body;

    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email is required' });
    }
    if (typeof password !== 'string' || password.length < 10) {
      return res.status(400).json({ error: 'Password must be at least 10 characters' });
    }
    if (!/[A-Z]/.test(password)) {
      return res.status(400).json({ error: 'Password must contain at least one uppercase letter' });
    }
    if (!/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must contain at least one number' });
    }
    if (!firstName || !firstName.trim()) {
      return res.status(400).json({ error: 'First name is required' });
    }

    const resolvedOrgName = isIndividual
      ? `${firstName} ${lastName || ''}`.trim()
      : (organizationName || '').trim();

    if (!resolvedOrgName) {
      return res.status(400).json({ error: 'Organization name is required' });
    }

    const pass = readSignupPass(req, email);
    if (!pass?.userId) return refuse(req, res, NOT_CONFIRMED);

    const workosInstance = signInService();

    // 1. The account whose address was proven, as the sign-in service has it now
    let workosUser;
    try {
      workosUser = await workosInstance.userManagement.getUser(pass.userId);
    } catch (workosError) {
      console.error('WorkOS getUser error:', reasonOf(workosError));
      if (workosError?.status === 404) return refuse(req, res, NOT_CONFIRMED);
      return res.status(503).json({ error: 'We can\'t finish your sign-up right now. Please try again in a moment.' });
    }
    if (!isProven(workosUser, email)) return refuse(req, res, NOT_CONFIRMED);
    // Before anything changes: nobody may have a record, or have had one, for the account or the address
    if (await hasRecord(prisma, workosUser)) return refuse(req, res, HAS_ACCOUNT);

    // 2. Its password. An older one, whoever chose it, stops working
    try {
      await workosInstance.userManagement.updateUser({
        userId: workosUser.id,
        password,
        firstName: firstName.trim(),
        lastName: (lastName || '').trim()
      });
    } catch (workosError) {
      console.error('WorkOS updateUser error:', reasonOf(workosError));
      if ([400, 422].includes(workosError?.status)) {
        return res.status(400).json({
          error: 'This password is too easy to guess, or too long. Please choose another one.'
        });
      }
      return res.status(503).json({ error: 'We can\'t finish your sign-up right now. Please try again in a moment.' });
    }

    // 3. Create DB user
    let user;
    try {
      user = await createUser(prisma, {
        id: workosUser.id,
        workos_user_id: workosUser.id,
        email: workosUser.email,
        name: `${firstName} ${lastName || ''}`.trim(),
        firstName: firstName.trim(),
        lastName: (lastName || '').trim(),
        password: 'workos_managed',
        isActive: true,
        info: {
          bio: '',
          phone: '',
          workos_user: true,
          onboardingComplete: true,
          onboardedAt: new Date().toISOString()
        },
        sub_organizationId: null
      });
    } catch (dbError) {
      console.error('DB user creation error:', reasonOf(dbError));
      return res.status(500).json({ error: 'We couldn\'t finish your sign-up. Please try again.' });
    }

    // 4. Create WorkOS organization
    let workosOrg = null;
    try {
      workosOrg = await workosInstance.organizations.createOrganization({
        name: resolvedOrgName,
        domainData: []
      });
    } catch (workosOrgError) {
      console.error('WorkOS organization creation error:', reasonOf(workosOrgError));
    }

    // 5. Create DB organization + sub-organization
    const organization = await prisma.organizations.create({
      data: {
        title: resolvedOrgName,
        description: null,
        workos_org_id: workosOrg?.id || null,
        createdBy: user.id,
        updatedby: user.id,
        published: true,
        status: 'active',
        type: isIndividual ? 'individual' : 'primary',
        info: {
          industry: industry || null,
          contactEmail: contactEmail || email || null,
          teamSize: isIndividual ? '1' : (teamSize || null),
          onboardedAt: new Date().toISOString(),
          selectedPlan: selectedPlan || 'essential',
          isIndividual: !!isIndividual
        }
      }
    });

    const subOrganization = await prisma.sub_organizations.create({
      data: {
        title: resolvedOrgName,
        description: `Primary sub-organization for ${resolvedOrgName}`,
        organizationId: organization.id,
        createdBy: user.id,
        updatedby: user.id
      }
    });

    // 6. Link user to sub-organization
    await prisma.user.update({
      where: { id: user.id },
      data: { sub_organizationId: subOrganization.id }
    });

    // 7. Assign Level 2 app role (Training Manager)
    try {
      const trainingManagerRole = await prisma.system_roles.findUnique({
        where: { slug: 'training_manager' }
      });

      if (trainingManagerRole) {
        await prisma.user_role_assignments.create({
          data: {
            userId: user.id,
            organizationId: organization.id,
            roleId: trainingManagerRole.id,
            assignedBy: user.id,
            isActive: true
          }
        });
      }
    } catch (roleError) {
      console.error('Error assigning app role:', reasonOf(roleError));
    }

    // 8. Create WorkOS membership
    let membership = null;
    if (workosOrg) {
      try {
        membership = await workosInstance.userManagement.createOrganizationMembership({
          userId: workosUser.id,
          organizationId: workosOrg.id,
          roleSlug: 'admin'
        });

        await prisma.organization_memberships.create({
          data: {
            workos_membership_id: membership.id,
            userId: user.id,
            organizationId: organization.id,
            workos_role: membership.role?.slug || 'admin',
            status: membership.status || 'active',
            cached_at: new Date()
          }
        });
      } catch (membershipError) {
        console.error('WorkOS membership creation error:', reasonOf(membershipError));
      }
    }

    // 9. Build and cache claims
    if (membership) {
      try {
        const memberships = await workosInstance.userManagement.listOrganizationMemberships({
          userId: workosUser.id
        });
        await buildAndCacheClaims(workosUser.id, memberships.data || [], []);
      } catch (claimsError) {
        console.error('Error building claims:', reasonOf(claimsError));
      }
    }

    // 10. Create subscription
    const planId = selectedPlan === 'professional' ? 'professional' : 'essential';
    try {
      const plan = await prisma.subscription_plans.findUnique({
        where: { planId }
      });

      if (plan) {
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
            reason: 'Sign-up',
            changedBy: user.id
          }
        });
      }
    } catch (subscriptionError) {
      console.error('Subscription creation error:', reasonOf(subscriptionError));
    }

    // 11. Stripe checkout for ALL plans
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
      console.error('Stripe checkout error:', reasonOf(stripeError));
    }

    // 12. Send team invitations
    if (workosOrg) {
      await inviteTeam({
        db: prisma, workos: invitationService(), teamInvites, organizationId: organization.id, workosOrgId: workosOrg.id,
        subOrganizationId: subOrganization.id, invitedBy: user.id, workosUserId: workosUser.id
      });
    }

    // 13. Set all session cookies
    const ORG_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

    const encryptedOrgData = encrypt({
      organizationId: organization.id,
      workosOrgId: organization.workos_org_id,
      title: organization.title,
      setAt: new Date().toISOString()
    });

    const isSecure = process.env.NODE_ENV === 'production';

    const cookies = [
      // The signed session, issued the same way as at sign-in
      buildSessionCookie({ userId: workosUser.id, sessionId: pass.sessionId, permissions: [] }),
      ...buildClearLegacyCookies(),
      clearSignupPass(),
      serialize('edwind_current_org', encryptedOrgData, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        maxAge: ORG_COOKIE_MAX_AGE,
        path: '/'
      })
    ];

    res.setHeader('Set-Cookie', cookies);

    return res.status(200).json({
      success: true,
      organization: {
        id: organization.id,
        title: organization.title,
        workos_org_id: organization.workos_org_id
      },
      selectedPlan: planId,
      checkoutUrl
    });
  })
});
