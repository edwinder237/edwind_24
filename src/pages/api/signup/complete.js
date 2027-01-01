import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { optional, text, yesNo } from '../../../lib/api/accepts.js';
import { buildAndCacheClaims } from '../../../lib/auth/claimsManager';
import { appendSetCookie, buildSessionCookie, buildClearLegacyCookies } from '../../../lib/auth/sessionIdentity.js';
import { markOf } from '../../../lib/auth/signIns.js';
import { firstCheckout, organizationCookie, toPlan } from '../../../lib/onboarding/onboardingAnswer.js';
import { completeOnboarding } from '../../../lib/onboarding/onboardingFlow.js';
import { isPausedFor, signupStep } from '../../../lib/signup/codeStep.js';
import { isProven } from '../../../lib/signup/provenAddress.js';
import { signInService } from '../../../lib/auth/signInService.js';
import { answerPaused } from '../../../lib/signup/signupPause.js';
import { clearSignupPass, readSignupPass } from '../../../lib/signup/signupPass.js';
import { createSignupRecord, findOwnSignup } from '../../../lib/signup/signupRecord.js';
import { TIMES } from '../../../lib/signup/times.js';
import { hasRecord, reasonOf } from '../../../lib/users/newUsers.js';

/**
 * The last step of a sign-up: sets the password and creates the record and the organisation. Only for
 * an address that was proven with a code (signup/code, signup/confirm). When a step fails the pass
 * stays, so the person can send the same again without a new code: it goes on from there.
 */
const notConfirmed = (res) => res.status(403).json({ code: 'EMAIL_NOT_CONFIRMED', error: 'Please confirm your email address first.' });
const hasAccount = (res) => res.status(409).json({ error: 'There already is an account or an invitation for this email address. Please sign in, or use the link in your invitation.' });

/** The sign-up can't go on with the pass of this browser, so that ends */
function refuse(res, answer) {
  appendSetCookie(res, [clearSignupPass()]);
  return answer(res);
}

export default createHandler({
  scope: 'public',
  // None is needed here: the step says below what is missing, in the words of the page, and only after the pause
  accepts: {
    POST: {
      body: {
        firstName: optional(text('The first name')),
        lastName: optional(text('The last name')),
        email: optional(text('The email address')),
        password: optional(text('The password')),
        selectedPlan: optional(text('The plan')),
        isIndividual: optional(yesNo('Whether it is one person')),
        organizationName: optional(text('The name of the organization')),
        industry: optional(text('The industry')),
        teamSize: optional(text('The size of the team')),
        contactEmail: optional(text('The contact\'s email address'))
      }
    }
  },
  POST: signupStep(async (req, res) => {
    const begun = Date.now();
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
      contactEmail
    } = req.body;

    if (!email?.trim()) {
      return res.status(400).json({ error: 'Email is required' });
    }
    if (!password || password.length < 10) {
      return res.status(400).json({ error: 'Password must be at least 10 characters' });
    }
    if (!/[A-Z]/.test(password)) {
      return res.status(400).json({ error: 'Password must contain at least one uppercase letter' });
    }
    if (!/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must contain at least one number' });
    }
    if (!firstName?.trim()) {
      return res.status(400).json({ error: 'First name is required' });
    }

    const resolvedOrgName = isIndividual
      ? `${firstName} ${lastName || ''}`.trim()
      : (organizationName || '').trim();

    if (!resolvedOrgName) {
      return res.status(400).json({ error: 'Organization name is required' });
    }

    const pass = readSignupPass(req, email);
    if (!pass?.userId) return notConfirmed(res);

    const workos = signInService();

    // 1. The account whose address was proven, as the sign-in service has it now
    let workosUser;
    try {
      workosUser = await workos.userManagement.getUser(pass.userId);
    } catch (workosError) {
      console.error('WorkOS getUser error:', reasonOf(workosError));
      if (workosError?.status === 404) return refuse(res, notConfirmed);
      return res.status(503).json({ error: 'We can\'t finish your sign-up right now. Please try again in a moment.' });
    }
    if (!isProven(workosUser, email)) return refuse(res, notConfirmed);
    // Before anything changes: nobody may have a record, or have had one, for the account or the
    // address, except the one this sign-up made itself before a step failed
    let user = await findOwnSignup(prisma, pass);
    if (await hasRecord(prisma, workosUser, { besides: user?.id })) return refuse(res, hasAccount);

    // 2. Its password. An older one, whoever chose it, stops working
    const name = { firstName: firstName.trim(), lastName: (lastName || '').trim() };
    try {
      await workos.userManagement.updateUser({ userId: workosUser.id, password, ...name });
    } catch (workosError) {
      console.error('WorkOS updateUser error:', reasonOf(workosError));
      if ([400, 422].includes(workosError?.status)) {
        return res.status(400).json({
          error: 'This password is too easy to guess, or too long. Please choose another one.'
        });
      }
      return res.status(503).json({ error: 'We can\'t finish your sign-up right now. Please try again in a moment.' });
    }

    // 3. The person, and then everything an organisation needs. From here on a retry goes on where it stopped
    user ??= await createSignupRecord(prisma, { pass, workosUser, ...name });
    if (!user) return refuse(res, hasAccount);
    const planId = toPlan(selectedPlan);
    const { organization } = await completeOnboarding({
      db: prisma,
      workos,
      user,
      workosUserId: workosUser.id,
      input: { organizationName: resolvedOrgName, isIndividual, industry, teamSize, contactEmail, planId },
      reason: 'Sign-up',
      buildClaims: buildAndCacheClaims,
      until: begun + TIMES.lastStep
    });

    const checkoutUrl = await firstCheckout({ organizationId: organization.id, planId, until: begun + TIMES.answer });

    res.setHeader('Set-Cookie', [
      // The signed session, issued the same way as at sign-in
      buildSessionCookie({ userId: workosUser.id, mark: markOf(user), permissions: [] }),
      ...buildClearLegacyCookies(),
      clearSignupPass(),
      organizationCookie(organization)
    ]);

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
