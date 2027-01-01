import { WorkOS } from '@workos-inc/node';
import prisma from '../../lib/prisma';
import { createHandler } from '../../lib/api/createHandler';
import { getCurrentOrganization, getUserOrganizations, setCurrentOrganization } from '../../lib/session/organizationSession';
import { getOrgSubscription } from '../../lib/features/subscriptionService';
import { getUserPermissions } from '../../lib/auth/permissionService';
import { isPlatformOwnerRole } from '../../lib/auth/assignableRoles';
import { isPlatformAdmin } from '../../lib/auth/platformAdmins.js';
import { buildClearSessionCookies, getSessionPermissions } from '../../lib/auth/sessionIdentity.js';
import { listActiveMemberships } from '../../lib/auth/workosMemberships.js';
import { publicUserInfo } from '../../lib/onboarding/onboardingClaim.js';
import { logFailure } from '../../lib/errors/errorLog.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

export default createHandler({
  scope: 'auth',
  newcomers: true,
  switching: true,
  GET: async (req, res) => {
    const userId = req.cookies.workos_user_id; // from the verified session

    if (!userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const workosUser = await workos.userManagement.getUser(userId);

    if (!workosUser) {
      return res.status(401).json({ error: 'User not found' });
    }

    // True when it couldn't be found out who the person is with us, where, or what they have there. The app then offers to
    // try again: it takes this neither for somebody without an organization, nor for somebody who went to another one, who
    // still has to pay, or who isn't allowed to do anything.
    let dbUnavailable = false;

    let memberships = [];
    let membershipsUnknown = false;
    let primaryRole = 'User';
    let organizationName = '';

    try {
      // The session check found none for a newcomer, a moment ago
      memberships = req.isNewcomer ? [] : await listActiveMemberships(workos, workosUser.id);

      if (memberships.length > 0) {
        const primaryMembership = memberships[0];
        primaryRole = primaryMembership.role?.slug || primaryMembership.role || 'User';
        organizationName = primaryMembership.organizationName || primaryMembership.organization?.name || organizationName;
      }
    } catch (membershipError) {
      logFailure('Error fetching memberships:', membershipError, req);
      membershipsUnknown = true;
    }

    let dbUser = null;
    try {
      dbUser = await prisma.user.findUnique({
        where: { workos_user_id: userId },
        include: {
          sub_organization: {
            include: {
              organization: true
            }
          }
        }
      });
    } catch (dbError) {
      logFailure('Error fetching user from database:', dbError, req);
      dbUnavailable = true;
    }

    if (dbUser && dbUser.isActive === false) {
      res.setHeader('Set-Cookie', buildClearSessionCookies());
      return res.status(401).json({
        error: 'Your account has been deactivated',
        code: 'ACCOUNT_INACTIVE'
      });
    }

    let currentOrgId = null;
    let currentWorkosOrgId = null;
    // True when an organization is selected but the user's live membership list has no entry for it
    let currentOrgMembershipMissing = false;
    let currentOrgName = organizationName;
    let currentSubOrgName = dbUser?.sub_organization?.title;
    let currentSubOrgId = dbUser?.sub_organizationId;

    try {
      currentOrgId = await getCurrentOrganization(req);
      if (!currentOrgId && memberships.length > 0) {
        // None is selected, or it is off: on with another one of theirs
        const [another] = await getUserOrganizations(req, workos);
        if (another) await setCurrentOrganization(req, res, another.id, workos);
        currentOrgId = another?.id ?? null;
      }

      if (currentOrgId) {
        const currentOrg = await prisma.organizations.findUnique({
          where: { id: currentOrgId },
          select: {
            id: true,
            title: true,
            workos_org_id: true
          }
        });

        if (currentOrg) {
          currentOrgName = currentOrg.title;
          currentWorkosOrgId = currentOrg.workos_org_id;

          const currentOrgMembership = currentOrg.workos_org_id
            ? memberships.find(m => m.organizationId === currentOrg.workos_org_id)
            : null;
          if (currentOrgMembership) {
            primaryRole = currentOrgMembership.role?.slug || currentOrgMembership.role || 'User';
          } else {
            currentOrgMembershipMissing = true;
            primaryRole = 'User'; // not the one they have somewhere else
          }

          const subOrgs = await prisma.sub_organizations.findMany({
            where: { organizationId: currentOrgId },
            select: { id: true, title: true },
            orderBy: { id: 'asc' }
          });

          if (subOrgs.length > 0) {
            const userSubOrg = subOrgs.find(so => so.id === dbUser?.sub_organizationId);
            if (userSubOrg) {
              currentSubOrgName = userSubOrg.title;
              currentSubOrgId = userSubOrg.id;
            } else {
              currentSubOrgName = subOrgs[0].title;
              currentSubOrgId = subOrgs[0].id;
            }
          } else {
            currentSubOrgName = null;
            currentSubOrgId = null;
          }
        }
      }
    } catch (orgError) {
      logFailure('Error fetching current organization:', orgError, req);
      dbUnavailable = true;
    }
    if (!currentOrgId && membershipsUnknown) dbUnavailable = true;

    let subscription = null;
    if (currentOrgId) {
      try {
        const subData = await getOrgSubscription(currentOrgId);
        if (subData) {
          subscription = {
            planId: subData.planId,
            planName: subData.plan?.name || 'Free',
            planFeatures: Array.isArray(subData.plan?.features) ? subData.plan.features : [],
            status: subData.status,
            trialStart: subData.trialStart || null,
            trialEnd: subData.trialEnd || null,
            requiresCheckout: !subData.stripeSubscriptionId
          };
        }
      } catch (subError) {
        logFailure('Error fetching subscription:', subError, req);
        dbUnavailable = true;
      }
    }

    let dbPermissions = [];
    let appRole = null;
    if (currentOrgId) {
      try {
        const permissionData = await getUserPermissions(userId, currentOrgId, primaryRole);
        dbPermissions = permissionData.permissions || [];
        appRole = permissionData.appRole;
      } catch (permError) {
        logFailure('Error fetching user permissions:', permError, req);
        dbUnavailable = true;
      }
    }

    const sessionPermissions = getSessionPermissions(req, { organizationId: currentWorkosOrgId, role: currentOrgMembershipMissing ? null : primaryRole });
    const allPermissions = [...new Set([...sessionPermissions, ...dbPermissions])];

    const resolvedSubscription = subscription || (dbUnavailable
      ? { planId: 'unknown', planName: 'Unknown', status: 'unavailable', requiresCheckout: false }
      : { planId: 'essential', planName: 'Essential', status: 'incomplete', requiresCheckout: true }
    );

    // The platform owner is never gated by an org's billing state: no checkout wall,
    // no inactive-subscription lock. The real status stays visible for display.
    // Only when the role really is the one held in the selected organization: a role taken
    // from another membership must not unlock the client while the API still refuses.
    if (isPlatformOwnerRole(primaryRole) && !currentOrgMembershipMissing) {
      resolvedSubscription.requiresCheckout = false;
      resolvedSubscription.ownerBypass = true;
    }
    // The owner console asks for the platform list instead, like its routes, and only the console opens by it
    if (isPlatformAdmin(userId)) resolvedSubscription.consoleOpen = true;

    const fullUser = {
      id: workosUser.id,
      workos_user_id: workosUser.id,
      email: workosUser.email,
      emailVerified: workosUser.emailVerified,
      firstName: workosUser.firstName,
      lastName: workosUser.lastName,
      name: `${workosUser.firstName || ''} ${workosUser.lastName || ''}`.trim() || workosUser.email,
      avatar: workosUser.profilePictureUrl || '/assets/images/users/default.png',
      thumb: workosUser.profilePictureUrl || '/assets/images/users/default.png',
      profilePictureUrl: workosUser.profilePictureUrl,
      role: primaryRole,
      // May open the owner console: decided by the platform list, never by a role
      isPlatformAdmin: isPlatformAdmin(userId),
      permissions: allPermissions,
      appRole: appRole,
      organizationName: currentOrgName,
      memberships: memberships,
      sub_organizationId: currentSubOrgId,
      subOrganizationName: currentSubOrgName,
      organizationId: currentOrgId || dbUser?.sub_organization?.organization?.id,
      createdAt: workosUser.createdAt,
      updatedAt: workosUser.updatedAt,
      directoryAttributes: {},
      subscription: resolvedSubscription,
      dbUnavailable,
      // The onboarding record stays on the server
      info: publicUserInfo(dbUser?.info)
    };

    res.status(200).json(fullUser);
  }
});
