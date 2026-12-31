import { createHandler } from '../../../../../lib/api/createHandler';
import { isPlatformAdmin, asksToDeactivate } from '../../../../../lib/auth/platformAdmins.js';
import prisma from '../../../../../lib/prisma';
import { publicUserInfo } from '../../../../../lib/onboarding/onboardingClaim.js';
import { MEMBERSHIPS, belongsElsewhere, changePerson, isOneOf, isOnIn } from '../../../../../lib/organization/organizationPeople.js';
import { invalidateClaimsCache } from '../../../../../lib/auth/claimsCache.js';
import { switchMembershipOff, switchMembershipOn } from '../../../../../lib/users/signInAccount.js';
import { invitationService } from '../../../../../lib/users/newUsers.js';
import { OFF_BY_PLATFORM, isOffByPlatform, revokeInvitationOf, switchedOff, switchedOn } from '../../../../../lib/users/signInRecord.js';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

const PERSON = { id: true, email: true, sub_organizationId: true, workos_user_id: true, isActive: true, info: true, organization_memberships: MEMBERSHIPS };
const UNREACHABLE = { error: 'The sign-in service could not be reached. Nothing was changed, please try again.' };
const ENDED = { error: 'This membership has ended at the sign-in service, so it can\'t be switched on again here. Please contact support.' };

/** Who also belongs to another organization keeps the account when they are switched off: only the membership here goes off */
const isOnlyHere = (person, organizationId) => Boolean(person.workos_user_id) && belongsElsewhere(person, organizationId);

/**
 * Switches a membership at the sign-in service, which comes before our records.
 * @returns {Promise<{status: number, body: Object}|null>} The answer when that isn't possible: then nothing has changed
 */
async function refusedAtService(req, person, isOn) {
  const service = invitationService(); // the one with a time limit
  try {
    if (!isOn) await switchMembershipOff(service, person.workos_user_id, req.orgContext.workosOrgId);
    else if (!await switchMembershipOn(service, person.workos_user_id, req.orgContext.workosOrgId)) return { status: 409, body: ENDED };
    return null;
  } catch (error) {
    logFailure('A membership could not be switched at the sign-in service:', error, req);
    return { status: 502, body: UNREACHABLE };
  }
}

export default createHandler({
  scope: 'admin',

  GET: async (req, res) => {
    const { organizationId, subOrganizationIds } = req.orgContext;
    const { id } = req.query;

    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        sub_organization: {
          select: { id: true, title: true }
        },
        organization_memberships: {
          where: { organizationId },
          include: {
            organization: {
              select: { id: true, title: true, workos_org_id: true }
            }
          }
        }
      }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, user, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    const isPlacedHere = subOrganizationIds.includes(user.sub_organizationId);
    return res.status(200).json({
      id: user.id,
      workos_user_id: isPlacedHere || user.sub_organizationId === null ? user.workos_user_id : null,
      isLinked: Boolean(user.workos_user_id),
      name: user.name,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      isActive: user.isActive && !user.organization_memberships.some(({ status }) => status === 'inactive'),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      // Where else they work isn't shown here
      sub_organization: isPlacedHere ? user.sub_organization : null,
      sub_organizationId: isPlacedHere ? user.sub_organizationId : null,
      // The onboarding record stays on the server
      info: publicUserInfo(user.info),
      organizations: user.organization_memberships.map(m => ({
        id: m.organization.id,
        title: m.organization.title,
        workos_org_id: m.organization.workos_org_id,
        role: m.workos_role,
        status: m.status,
        membershipId: m.workos_membership_id
      }))
    });
  },

  PUT: async (req, res) => {
    const { organizationId, subOrganizationIds, workosOrgId } = req.orgContext;
    const { id } = req.query;

    const existingUser = await prisma.user.findUnique({ where: { id }, select: PERSON });

    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, existingUser, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    const { isActive, sub_organizationId, firstName, lastName, name } = req.body;
    const updateData = {};

    // A platform admin's account is never deactivated from an organization's user screen
    if (asksToDeactivate(isActive) && isPlatformAdmin(existingUser.workos_user_id)) {
      return res.status(403).json({ error: 'This account cannot be deactivated here' });
    }

    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be true or false' });
    }

    if (isActive === true && isOffByPlatform(existingUser)) {
      return res.status(403).json({ error: OFF_BY_PLATFORM });
    }

    // The form sends this with every save, so only a change from on to off switches somebody off
    const isSwitchedOff = isActive === false && isOnIn(existingUser, organizationId);

    // Somebody who works in another organization at the moment stays there. The form sends none for them
    const isPlacedElsewhere = existingUser.sub_organizationId !== null && !subOrganizationIds.includes(existingUser.sub_organizationId);
    if (isPlacedElsewhere && sub_organizationId) {
      return res.status(409).json({ error: 'The sub-organization of this person can\'t be changed at the moment' });
    }

    if (sub_organizationId !== undefined && !isPlacedElsewhere) {
      if (sub_organizationId !== null) {
        if (!subOrganizationIds.includes(sub_organizationId)) {
          return res.status(400).json({ error: 'Sub-organization does not belong to your organization' });
        }
        const subOrg = await prisma.sub_organizations.findUnique({
          where: { id: sub_organizationId }
        });
        if (!subOrg) {
          return res.status(400).json({ error: 'Sub-organization not found' });
        }
      }
      updateData.sub_organizationId = sub_organizationId;
    }

    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (name !== undefined) updateData.name = name;

    // Switched on or off here, or undefined when the membership stays as it is
    const isMembershipOff = existingUser.organization_memberships.some(({ status, organization }) => organization.id === organizationId && status === 'inactive');
    let isOn;
    if (isSwitchedOff && isOnlyHere(existingUser, organizationId)) isOn = false;
    if (isActive === true && isMembershipOff) isOn = true;
    const isAccountOff = isSwitchedOff && isOn === undefined;

    const refused = isOn === undefined ? null : await refusedAtService(req, existingUser, isOn);
    if (refused) return res.status(refused.status).json(refused.body);
    const updatedUser = await changePerson(prisma, id, organizationId, {
      isOn,
      change: (person) => {
        if (isActive === true) return isOffByPlatform(person) ? null : { ...updateData, ...switchedOn(person) };
        return isAccountOff ? { ...updateData, ...switchedOff(person) } : updateData;
      },
      include: { sub_organization: { select: { id: true, title: true } } }
    });
    // Switched off in the owner console at the same moment
    if (!updatedUser) return res.status(403).json({ error: OFF_BY_PLATFORM });
    if (isOn !== undefined) await invalidateClaimsCache(existingUser.workos_user_id);
    if (isAccountOff) await revokeInvitationOf(invitationService(), existingUser, workosOrgId);

    return res.status(200).json({
      success: true,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
        isActive: updatedUser.isActive && (isOn ?? !isMembershipOff),
        sub_organization: subOrganizationIds.includes(updatedUser.sub_organizationId) ? updatedUser.sub_organization : null
      }
    });
  },

  DELETE: async (req, res) => {
    const { organizationId, workosOrgId } = req.orgContext;
    const { id } = req.query;

    const existingUser = await prisma.user.findUnique({ where: { id }, select: PERSON });

    if (!existingUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!await isOneOf(prisma, existingUser, req.orgContext)) {
      return res.status(403).json({ error: 'User does not belong to your organization' });
    }

    // A platform admin's account is never deactivated from an organization's user screen
    if (isPlatformAdmin(existingUser.workos_user_id)) {
      return res.status(403).json({ error: 'This account cannot be deactivated here' });
    }

    const onlyHere = isOnlyHere(existingUser, organizationId);
    const refused = onlyHere ? await refusedAtService(req, existingUser, false) : null;
    if (refused) return res.status(refused.status).json(refused.body);
    await changePerson(prisma, id, organizationId, onlyHere ? { isOn: false } : { change: (person) => switchedOff(person) });
    if (onlyHere) await invalidateClaimsCache(existingUser.workos_user_id);
    else await revokeInvitationOf(invitationService(), existingUser, workosOrgId);

    return res.status(200).json({
      success: true,
      message: 'User deactivated successfully',
      user: { id: existingUser.id, email: existingUser.email, isActive: false }
    });
  }
});
