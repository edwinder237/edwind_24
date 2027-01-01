import { useEffect } from 'react';
import { Container, Typography, Box, CircularProgress } from '@mui/material';
import { serialize } from 'cookie';
import prisma from '../lib/prisma';
import { buildAndCacheClaims } from '../lib/auth/claimsManager';
import { encrypt } from '../lib/crypto/index.js';
import { generateCsrfToken, csrfCookieHeader } from '../lib/security/csrf';
import { buildClearLegacyCookies, buildClearOrganizationCookie, buildClearSessionCookies, buildSessionCookie } from '../lib/auth/sessionIdentity.js';
import { checkSignInReturn, describeSignInReturn, isSignInAgain, readStateCookie, buildClearStateCookie } from '../lib/auth/signInState.js';
import { markAtSignIn } from '../lib/auth/signIns.js';
import { startSignIn } from '../lib/auth/signInStart.js';
import { isNewcomer } from '../lib/onboarding/newcomers.js';
import { addressToKeep } from '../lib/users/addresses.js';
import { arrivalCookie, clearArrival, isProvenHere } from '../lib/signup/arrivalPass.js';
import { clearBeforeLinking, needsCode } from '../lib/signup/provenAddress.js';
import { createUserAtSignIn, reasonOf } from '../lib/users/newUsers.js';
import { acceptInvitations, isInvited, isLinked, isShutOut, noteJustAccepted, organizationAtSignIn, recordAtSignIn } from '../lib/users/signInRecord.js';
import { logFailure } from '../lib/errors/errorLog.js';
import { getCurrentOrganization } from '../lib/session/organizationSession.js';
import { withRequestMemory } from '../lib/api/requestMemory.js';
import { signInService } from '../lib/auth/signInService.js';

// Where a sign-in that could not be completed lands: the home page, which shows a notice
const SIGN_IN_FAILED_PATH = '/?error=authentication_failed';

// No session is issued: clear any session cookies and land on the home page with the notice
const refuseInactive = (res) => {
  res.setHeader('Set-Cookie', [...buildClearSessionCookies(), buildClearStateCookie()]);
  return { redirect: { destination: '/?error=account_inactive', permanent: false } };
};

// Nor for somebody who can't come in now: the notice to try again
const refuseSignIn = (res) => {
  res.setHeader('Set-Cookie', [...buildClearSessionCookies(), buildClearStateCookie()]);
  return { redirect: { destination: SIGN_IN_FAILED_PATH, permanent: false } };
};

// Neither for somebody whose address isn't proven: they get the page where they can type in a code.
// Their session at the sign-in service ends too: otherwise that would bring them straight back here,
// also when they mistyped the address there
const refuseUnproven = async (res, service, sessionId, arrival) => {
  console.warn('[sign-in] No session: the address is not proven yet.');
  try {
    if (sessionId) await service.userManagement.revokeSession({ sessionId });
  } catch (error) {
    console.error('[sign-in] A session at the sign-in service could not be ended:', reasonOf(error));
  }
  res.setHeader('Set-Cookie', [...buildClearSessionCookies(), buildClearStateCookie(), arrivalCookie(arrival)]);
  return { redirect: { destination: '/confirm-email', permanent: false } };
};

const CallbackPage = () => {
  useEffect(() => {
    // The actual authentication was handled in getServerSideProps
    // This component just shows a loading message while redirecting
  }, []);

  return (
    <Container maxWidth="sm">
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh'
        }}
      >
        <CircularProgress sx={{ mb: 2 }} />
        <Typography variant="h6" gutterBottom>
          Completing authentication...
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Please wait while we sign you in.
        </Typography>
      </Box>
    </Container>
  );
};

async function completeSignIn(context) {
  try {
    const { code } = context.query;
    
    if (!code) {
      return {
        redirect: {
          destination: SIGN_IN_FAILED_PATH,
          permanent: false,
        },
      };
    }

    // Complete the sign-in only if this browser started it: the state in the address
    // must equal the one in the cookie. The code is not used otherwise.
    const signInReturn = {
      cookieState: readStateCookie(context.req.headers.cookie),
      queryState: context.query.state
    };
    const returnCheck = checkSignInReturn(signInReturn);

    if (returnCheck === 'retry') {
      // One line, no values, so it can be seen how often this happens
      console.info(`[sign-in] Return did not match a sign-in started here (${describeSignInReturn(signInReturn)}); starting a fresh sign-in.`);

      // Start a fresh sign-in from here, once. A sign-in the provider started by itself
      // (an accepted invitation, for example) comes straight back, this time with our state.
      const { url, cookie } = startSignIn({ retry: true });
      context.res.setHeader('Set-Cookie', cookie);
      return {
        redirect: {
          destination: url,
          permanent: false,
        },
      };
    }

    if (returnCheck !== 'match') {
      console.warn(`[sign-in] Second attempt did not match either (${describeSignInReturn(signInReturn)}); sign-in refused.`);
      context.res.setHeader('Set-Cookie', buildClearStateCookie());
      return {
        redirect: {
          destination: SIGN_IN_FAILED_PATH,
          permanent: false,
        },
      };
    }

    const isAgain = isSignInAgain(context.query.state);

    // Exchange the code for a session
    const workosInstance = signInService();
    const authResult = await workosInstance.userManagement.authenticateWithCode({
      code,
      clientId: process.env.WORKOS_CLIENT_ID,
    });

    const { user, accessToken, organizationId: workosOrgId, authenticationMethod } = authResult;

    // Extract session ID and permissions from the access token JWT
    const tokenParts = accessToken.split('.');
    let sessionId = null;
    let granted = {}; // the permissions, and the role and the organization they belong to
    if (tokenParts.length === 3) {
      const payload = JSON.parse(Buffer.from(tokenParts[1], 'base64').toString());
      sessionId = payload.sid;

      granted = { permissions: payload.permissions || [], role: payload.role ?? null, organizationId: payload.org_id };
    }

    // Fetch user's organization memberships from WorkOS
    let askedAt;
    const fetchMemberships = async () => {
      askedAt = Date.now();
      try {
        const membershipResponse = await workosInstance.userManagement.listOrganizationMemberships({
          userId: user.id,
          limit: 100 // 10 without it, and the others would count as ended
        });
        return membershipResponse.data || [];
      } catch (membershipError) {
        logFailure('Error fetching memberships:', membershipError, context.req);
        return null; // Goes on with our own records. The first request asks again
      }
    };
    // The mark is read before all the rest: whoever signs out everywhere meanwhile ends this sign-in too
    const [mark, firstMemberships] = await Promise.all([markAtSignIn(prisma, user.id), fetchMemberships()]);
    let memberships = firstMemberships;

    // Sync user with database
    let isNewUser = false;
    let needsOnboarding = false;
    let hasRecord = false; // an active one that is linked to this account

    try {
      const service = signInService();
      const { record: existingUser, isUnproven, isOfAnother } = await recordAtSignIn(prisma, service, user);
      const isFirst = existingUser?.workos_user_id !== user.id;
      if (isFirst && authenticationMethod === 'Impersonation') {
        console.warn('[sign-in] No session: somebody looked in from the sign-in service, at an account without a record.');
        return refuseSignIn(context.res);
      }
      const askForCode = () => refuseUnproven(context.res, service, sessionId, { userId: user.id, email: user.email, isByPassword: authenticationMethod === 'Password' });
      if (isUnproven) return await askForCode();
      if (isOfAnother) {
        console.warn('[sign-in] No session: the record with this address belongs to another account.');
        return refuseSignIn(context.res);
      }

      // Somebody who was invited is switched on by their first sign-in, below
      const isPendingInvite = existingUser !== null && isInvited(existingUser);

      // Block inactive and deleted users from logging in, and new people of an organization that is switched off
      if (await isShutOut(prisma, existingUser, user)) return refuseInactive(context.res);

      // The first time for this account: nothing of it stays with anybody else
      if (isFirst && !isProvenHere(context.req, user)) {
        if (needsCode(user, authenticationMethod)) {
          await noteJustAccepted(service, user);
          return await askForCode();
        }
        if (!await clearBeforeLinking(user, sessionId)) return refuseSignIn(context.res);
      }

      // The first time, without the link in their invitation: that is accepted now
      if (!existingUser?.workos_user_id && await acceptInvitations(prisma, service, user.email)) {
        memberships = await fetchMemberships();
      }

      if (!existingUser) {
        isNewUser = true;
        hasRecord = await createUserAtSignIn(prisma, user);
        needsOnboarding = true;
      } else {
        hasRecord = existingUser.workos_user_id === user.id;

        // Check if this is an invited user being linked (had no workos_user_id before)
        const wasInvitedUser = !existingUser.workos_user_id;

        // Check if existing user needs onboarding
        const userInfo = existingUser.info || {};
        // Invited users with a sub_organizationId don't need onboarding
        if (!userInfo.onboardingComplete && !existingUser.sub_organizationId) {
          // User exists but hasn't completed onboarding
          needsOnboarding = true;
        }

        // Update existing user's profile from WorkOS on every login
        const updatedName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || existingUser.name || 'WorkOS User';

        // For invited users, also mark onboarding as complete (they're joining an existing org)
        const updatedInfo = wasInvitedUser && existingUser.sub_organizationId
          ? { ...(existingUser.info || {}), onboardingComplete: true, workos_user: true }
          : undefined;

        await prisma.user.update({
          // A record is linked only as it was read: nobody else was linked or switched it off since
          where: { id: existingUser.id, ...(!hasRecord && { updatedAt: existingUser.updatedAt }) },
          data: {
            workos_user_id: user.id, // Link WorkOS user ID (important for invited users!)
            ...(isPendingInvite ? { isActive: true } : {}),
            email: addressToKeep(existingUser.email, user.email), // Sync email in case it changed
            name: updatedName, // Sync full name from WorkOS
            firstName: user.firstName || existingUser.firstName,
            lastName: user.lastName || existingUser.lastName,
            ...(updatedInfo ? { info: updatedInfo } : {})
          }
        });
        hasRecord = true;
      }
    } catch (dbError) {
      console.error('Database sync error:', reasonOf(dbError));
      // Goes on only for a person whose record is known: their details can be updated at the next sign-in.
      // The record can have changed since it was read, because another tab of theirs was first
      if (!hasRecord && dbError?.code === 'P2025') hasRecord = await isLinked(prisma, user.id);
    }

    // Without a record the person can't use the app: no session, and the notice to try again
    if (!hasRecord) return refuseSignIn(context.res);

    // Build and cache permission claims. No answer doesn't mean that they have none
    try {
      if (memberships) await buildAndCacheClaims(user.id, memberships, askedAt);
    } catch (claimsError) {
      logFailure('Error building claims:', claimsError, context.req);
      // Continue with authentication even if claims building fails
    }

    // Build organization cookie
    let orgCookie = null;

    try {
      // Beside an open page: on in the organization that it shows
      const stayIn = isAgain ? await getCurrentOrganization(context.req) : null;
      const { organization: selectedOrg, isOut } = await organizationAtSignIn(prisma, user.id, memberships ?? [], workosOrgId, stayIn);
      if (isOut && !await isNewcomer(prisma, user.id)) return refuseInactive(context.res);

      // Create the cookie if we found an organization
      if (selectedOrg) {
        const encryptedData = encrypt({
          organizationId: selectedOrg.id,
          workosOrgId: selectedOrg.workos_org_id,
          title: selectedOrg.title,
          setAt: new Date().toISOString()
        });

        orgCookie = serialize('edwind_current_org', encryptedData, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          maxAge: 30 * 24 * 60 * 60, // 30 days
          path: '/'
        });
      }
    } catch (orgError) {
      logFailure('Error setting organization cookie:', orgError, context.req);
      // Continue without setting org cookie
    }

    // Issue the signed session. It carries the user, the WorkOS session id (for sign-out)
    // and the permissions WorkOS granted, all taken from the exchange above.
    const cookies = [
      buildSessionCookie({ userId: user.id, sessionId, mark, ...granted }),
      ...buildClearLegacyCookies(),
      buildClearStateCookie(), // the state works once
      clearArrival(),
      csrfCookieHeader(generateCsrfToken()),
    ];

    // Add organization cookie if we have one
    // Without one, the choice of whoever used this browser before doesn't stay. Beside an open page it does: it is theirs
    if (orgCookie) {
      cookies.push(orgCookie);
    } else if (!isAgain) {
      cookies.push(buildClearOrganizationCookie());
    }

    context.res.setHeader('Set-Cookie', cookies);


    // Redirect based on onboarding status
    const redirectDestination = needsOnboarding ? '/onboarding' : (isAgain ? '/auth/again?done=1' : '/projects');

    return {
      redirect: {
        destination: redirectDestination,
        permanent: false,
      },
    };
  } catch (error) {
    logFailure('Error in callback:', error, context.req);
    context.res.setHeader('Set-Cookie', buildClearStateCookie());
    return {
      redirect: {
        destination: SIGN_IN_FAILED_PATH,
        permanent: false,
      },
    };
  }
}

/** The questions to the sign-in service share one limit with it, as on every route */
export const getServerSideProps = withRequestMemory(completeSignIn);

export default CallbackPage;
