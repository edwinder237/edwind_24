import prisma from '../../../lib/prisma';
import { LONG, STAYS, listOf, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { readOwnAccount } from '../../../lib/auth/ownAccount.js';
import { listActiveMemberships } from '../../../lib/auth/workosMemberships.js';
import { getCurrentOrganization } from '../../../lib/session/organizationSession';
import { getOrgSubscription, getResourceUsage } from '../../../lib/features/subscriptionService';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { ServiceUnavailableError } from '../../../lib/errors/index.js';
import { signInService } from '../../../lib/auth/signInService.js';

function checkAuth(req, res) {
  const userId = req.cookies.workos_user_id;
  if (!userId || userId === 'undefined' || userId === 'null') {
    res.status(401).json({ error: 'Not authenticated' });
    return null;
  }
  return userId;
}

/** Both are needed, so an empty one changes nothing */
const ownName = (what) => optional(text(what, { max: 100 }), { empty: STAYS });
const line = (what, options) => optional(text(what, options), { empty: '' });

export default createHandler({
  scope: 'auth',
  accepts: {
    PUT: {
      body: {
        firstName: ownName('Your first name'),
        lastName: ownName('Your last name'),
        phone: line('Your phone number'),
        countryCode: line('The country code'),
        timezone: line('Your time zone'),
        designation: line('Your designation'),
        skills: optional(listOf('The list of skills', text('a skill')), { empty: [] }),
        bio: line('The text about you', { max: LONG }),
        notificationSettings: optional(recordOf('The notification settings', {
          emailOnProjectUpdate: optional(yesNo('the setting for projects'), { empty: false }),
          emailOnNewParticipant: optional(yesNo('the setting for participants'), { empty: false }),
          emailOnEventReminder: optional(yesNo('the setting for events'), { empty: false }),
          emailOnReportReady: optional(yesNo('the setting for reports'), { empty: false })
        }), { empty: STAYS })
      }
    }
  },
  GET: async (req, res) => {
    const userId = checkAuth(req, res);
    if (!userId) return;

    const workosUser = await readOwnAccount(signInService(), userId, { req, res });

    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: userId },
      include: {
        sub_organization: {
          include: {
            organization: true
          }
        }
      }
    });

    let memberships = [];
    let primaryRole = 'User';
    let organizationName = '';

    try {
      memberships = await listActiveMemberships(signInService(), workosUser.id);

      if (memberships.length > 0) {
        primaryRole = memberships[0].role?.slug || memberships[0].role || 'User';
        organizationName = memberships[0].organizationName || memberships[0].organization?.name || '';
      }
    } catch (membershipError) {
      logFailure('Error fetching memberships:', membershipError, req);
    }

    let currentOrgId = null;
    let currentOrgName = organizationName;
    let currentSubOrgName = dbUser?.sub_organization?.title;
    let currentSubOrgId = dbUser?.sub_organizationId;

    try {
      currentOrgId = await getCurrentOrganization(req);
      if (currentOrgId) {
        const currentOrg = await prisma.organizations.findUnique({
          where: { id: currentOrgId },
          select: { id: true, title: true, workos_org_id: true }
        });
        if (currentOrg) {
          currentOrgName = currentOrg.title;

          // The role they have there, and none from somewhere else: the same as in /api/user
          const currentOrgMembership = currentOrg.workos_org_id
            ? memberships.find(m => m.organizationId === currentOrg.workos_org_id)
            : null;
          primaryRole = currentOrgMembership?.role?.slug || currentOrgMembership?.role || 'User';
        }
      }
    } catch (orgError) {
      logFailure('Error fetching current organization:', orgError, req);
    }

    let subscription = null;
    let usage = null;

    if (currentOrgId) {
      try {
        subscription = await getOrgSubscription(currentOrgId);
        usage = await getResourceUsage(currentOrgId);
      } catch (subError) {
        logFailure('Error fetching subscription:', subError, req);
      }
    }

    const profileInfo = dbUser?.info || {};

    const profile = {
      id: workosUser.id,
      workos_user_id: workosUser.id,
      email: workosUser.email,
      emailVerified: workosUser.emailVerified,
      firstName: workosUser.firstName || '',
      lastName: workosUser.lastName || '',
      name: `${workosUser.firstName || ''} ${workosUser.lastName || ''}`.trim() || workosUser.email,
      avatar: workosUser.profilePictureUrl || '/assets/images/users/default.png',
      profilePictureUrl: workosUser.profilePictureUrl,
      role: primaryRole,
      organizationId: currentOrgId,
      organizationName: currentOrgName,
      sub_organizationId: currentSubOrgId,
      subOrganizationName: currentSubOrgName,
      memberships: memberships,
      phone: profileInfo.phone || '',
      countryCode: profileInfo.countryCode || '+1',
      timezone: profileInfo.timezone || 'America/New_York',
      designation: profileInfo.designation || '',
      skills: profileInfo.skills || [],
      bio: profileInfo.bio || '',
      notificationSettings: profileInfo.notifications || {
        orderConfirmation: true,
        languageChange: true,
        emailOnProjectUpdate: true,
        emailOnNewParticipant: true
      },
      subscription: subscription ? {
        planId: subscription.planId,
        planName: subscription.plan?.name || 'Free',
        status: subscription.status,
        currentPeriodEnd: subscription.currentPeriodEnd,
        trialStart: subscription.trialStart || null,
        trialEnd: subscription.trialEnd || null,
        resourceLimits: subscription.customLimits || subscription.plan?.resourceLimits || {},
        features: subscription.customFeatures || subscription.plan?.features || []
      } : {
        planId: 'essential',
        planName: 'Essential',
        status: 'active',
        resourceLimits: { maxProjects: 5, maxParticipants: 10, maxCourses: 3, maxCurriculums: 2 },
        features: []
      },
      usage: usage || {
        projects: 0,
        participants: 0,
        courses: 0,
        curriculums: 0
      },
      createdAt: workosUser.createdAt,
      updatedAt: workosUser.updatedAt
    };

    return res.status(200).json(profile);
  },

  PUT: async (req, res) => {
    const userId = checkAuth(req, res);
    if (!userId) return;

    const {
      firstName,
      lastName,
      phone,
      countryCode,
      timezone,
      designation,
      skills,
      bio,
      notificationSettings
    } = req.body;

    if (firstName !== undefined || lastName !== undefined) {
      // The next sign-in takes the name from the service, so a name that it doesn't have isn't saved here either
      try {
        await signInService().userManagement.updateUser({ userId, firstName, lastName });
      } catch (error) {
        logFailure('The name could not be changed at the sign-in service:', error, req);
        throw new ServiceUnavailableError('Your changes could not be saved. Please try again in a few minutes.');
      }
    }

    const saved = await prisma.$transaction(async (tx) => {
      // The person is held first: their info holds more than what this page changes
      await tx.user.updateMany({ where: { workos_user_id: userId }, data: { workos_user_id: userId } });
      const existingUser = await tx.user.findUnique({
        where: { workos_user_id: userId }
      });
      if (!existingUser) return null;

      const updatedInfo = {
        ...(existingUser.info || {}),
        ...(phone !== undefined && { phone }),
        ...(countryCode !== undefined && { countryCode }),
        ...(timezone !== undefined && { timezone }),
        ...(designation !== undefined && { designation }),
        ...(skills !== undefined && { skills }),
        ...(bio !== undefined && { bio }),
        ...(notificationSettings !== undefined && { notifications: notificationSettings })
      };

      await tx.user.update({
        where: { workos_user_id: userId },
        data: {
          ...(firstName !== undefined && { firstName }),
          ...(lastName !== undefined && { lastName }),
          ...(firstName !== undefined || lastName !== undefined) && {
            name: `${firstName || existingUser.firstName} ${lastName || existingUser.lastName}`.trim()
          },
          info: updatedInfo,
          updatedAt: new Date()
        }
      });
      return { existingUser, updatedInfo };
    });

    if (!saved) {
      return res.status(404).json({ error: 'User not found in database' });
    }

    const { existingUser, updatedInfo } = saved;
    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      updated: {
        firstName: firstName || existingUser.firstName,
        lastName: lastName || existingUser.lastName,
        phone: updatedInfo.phone,
        timezone: updatedInfo.timezone,
        designation: updatedInfo.designation,
        skills: updatedInfo.skills,
        bio: updatedInfo.bio
      }
    });
  }
});
