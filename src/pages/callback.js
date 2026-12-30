import { useEffect } from 'react';
import { Container, Typography, Box, CircularProgress } from '@mui/material';
import { WorkOS } from '@workos-inc/node';
import { serialize } from 'cookie';
import prisma from '../lib/prisma';
import { buildAndCacheClaims } from '../lib/auth/claimsManager';
import { encrypt } from '../lib/crypto/index.js';
import { generateCsrfToken, csrfCookieHeader } from '../lib/security/csrf';
import { buildSessionCookie, buildClearLegacyCookies, buildClearSessionCookies } from '../lib/auth/sessionIdentity.js';
import { checkSignInReturn, describeSignInReturn, readStateCookie, buildClearStateCookie } from '../lib/auth/signInState.js';
import { startSignIn } from '../lib/auth/signInStart.js';

// Where a sign-in that could not be completed lands: the home page, which shows a notice
const SIGN_IN_FAILED_PATH = '/?error=authentication_failed';

// Initialize WorkOS only when needed to avoid build-time errors
let workos;

const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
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
        <Typography variant="body2" color="text.secondary">
          Please wait while we sign you in.
        </Typography>
      </Box>
    </Container>
  );
};

export async function getServerSideProps(context) {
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

    // Exchange the code for a session
    const workosInstance = getWorkOS();
    const authResult = await workosInstance.userManagement.authenticateWithCode({
      code,
      clientId: process.env.WORKOS_CLIENT_ID,
    });

    const { user, accessToken, organizationId: workosOrgId } = authResult;

    // Extract session ID and permissions from the access token JWT
    const tokenParts = accessToken.split('.');
    let sessionId = null;
    let jwtPermissions = [];
    if (tokenParts.length === 3) {
      const payload = JSON.parse(Buffer.from(tokenParts[1], 'base64').toString());
      sessionId = payload.sid;

      // Extract permissions from JWT
      // WorkOS includes permissions in the JWT token
      jwtPermissions = payload.permissions || [];

    }

    // Fetch user's organization memberships from WorkOS
    let memberships = [];
    try {
      const membershipResponse = await workosInstance.userManagement.listOrganizationMemberships({
        userId: user.id
      });
      memberships = membershipResponse.data || [];
    } catch (membershipError) {
      console.error('Error fetching memberships:', membershipError);
      // Continue without memberships - will be handled during sync
    }

    // Sync user with database
    let isNewUser = false;
    let needsOnboarding = false;

    try {
      // First try to find by workos_user_id
      let existingUser = await prisma.user.findUnique({
        where: { workos_user_id: user.id }
      });

      // If not found by workos_user_id, try to find by email (for invited users)
      if (!existingUser) {
        existingUser = await prisma.user.findUnique({
          where: { email: user.email }
        });
      }

      // Check if this is a pending invited user accepting their invitation
      // Pending users have isActive=false but no workos_user_id yet
      const isPendingInvite = existingUser && existingUser.isActive === false && !existingUser.workos_user_id;

      if (isPendingInvite) {
        // Activate the invited user on first login
        await prisma.user.update({
          where: { id: existingUser.id },
          data: { isActive: true }
        });
        existingUser.isActive = true;
      }

      // Block inactive users from logging in (but not pending invites — they were just activated above)
      if (existingUser && existingUser.isActive === false) {
        // No session is issued: clear any session cookies and land on the home page with the notice.
        context.res.setHeader('Set-Cookie', [...buildClearSessionCookies(), buildClearStateCookie()]);

        return {
          redirect: {
            destination: '/?error=account_inactive',
            permanent: false,
          },
        };
      }

      if (!existingUser) {
        isNewUser = true;

        // Create new user with workos_user_id (no sub_organization yet - will be set during onboarding)
        await prisma.user.create({
          data: {
            id: user.id,
            workos_user_id: user.id, // Store WorkOS user ID
            email: user.email,
            name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'WorkOS User',
            firstName: user.firstName || 'WorkOS',
            lastName: user.lastName || 'User',
            username: user.email.split('@')[0],
            password: 'workos_managed',
            isActive: true,
            info: {
              bio: '',
              phone: '',
              workos_user: true,
              onboardingComplete: false
            },
            sub_organizationId: null // Will be set during onboarding
          }
        });
        needsOnboarding = true;
      } else {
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
          where: { id: existingUser.id },
          data: {
            workos_user_id: user.id, // Link WorkOS user ID (important for invited users!)
            email: user.email, // Sync email in case it changed
            name: updatedName, // Sync full name from WorkOS
            firstName: user.firstName || existingUser.firstName,
            lastName: user.lastName || existingUser.lastName,
            ...(updatedInfo ? { info: updatedInfo } : {})
          }
        });

      }
    } catch (dbError) {
      console.error('Database sync error:', dbError);
      // Continue with authentication even if DB sync fails
    }

    // Build and cache permission claims with JWT permissions
    try {
      await buildAndCacheClaims(user.id, memberships, jwtPermissions);
    } catch (claimsError) {
      console.error('Error building claims:', claimsError);
      // Continue with authentication even if claims building fails
    }

    // Build organization cookie
    // Priority: 1) WorkOS selection from auth, 2) User's sub-organization, 3) First membership
    let orgCookie = null;
    let selectedOrg = null;

    try {
      // 1. Try to get org from WorkOS auth result
      if (workosOrgId) {
        selectedOrg = await prisma.organizations.findFirst({
          where: { workos_org_id: workosOrgId },
          select: {
            id: true,
            workos_org_id: true,
            title: true
          }
        });
      }

      // 2. If no org from WorkOS, try to get from user's sub_organization
      if (!selectedOrg) {
        const dbUser = await prisma.user.findFirst({
          where: {
            OR: [
              { workos_user_id: user.id },
              { email: user.email }
            ]
          },
          select: {
            sub_organization: {
              select: {
                organization: {
                  select: {
                    id: true,
                    workos_org_id: true,
                    title: true
                  }
                }
              }
            }
          }
        });

        if (dbUser?.sub_organization?.organization) {
          selectedOrg = dbUser.sub_organization.organization;
        }
      }

      // 3. If still no org, try first membership
      if (!selectedOrg && memberships.length > 0) {
        const firstMembershipOrgId = memberships[0].organizationId;
        selectedOrg = await prisma.organizations.findFirst({
          where: { workos_org_id: firstMembershipOrgId },
          select: {
            id: true,
            workos_org_id: true,
            title: true
          }
        });
      }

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
      console.error('Error setting organization cookie:', orgError);
      // Continue without setting org cookie
    }

    // Issue the signed session. It carries the user, the WorkOS session id (for sign-out)
    // and the permissions WorkOS granted, all taken from the exchange above.
    const cookies = [
      buildSessionCookie({ userId: user.id, sessionId, permissions: jwtPermissions }),
      ...buildClearLegacyCookies(),
      buildClearStateCookie(), // the state works once
      csrfCookieHeader(generateCsrfToken()),
    ];

    // Add organization cookie if we have one
    if (orgCookie) {
      cookies.push(orgCookie);
    }

    context.res.setHeader('Set-Cookie', cookies);


    // Redirect based on onboarding status
    const redirectDestination = needsOnboarding ? '/onboarding' : '/projects';

    return {
      redirect: {
        destination: redirectDestination,
        permanent: false,
      },
    };
  } catch (error) {
    console.error('Error in callback:', error);
    context.res.setHeader('Set-Cookie', buildClearStateCookie());
    return {
      redirect: {
        destination: SIGN_IN_FAILED_PATH,
        permanent: false,
      },
    };
  }
}

export default CallbackPage;