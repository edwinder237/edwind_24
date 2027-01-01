import { createHandler } from '../../../../../lib/api/createHandler';
import { STAYS, id, oneOf, optional, text } from '../../../../../lib/api/accepts.js';
import { isPlatformAdmin, asksToDeactivate } from '../../../../../lib/auth/platformAdmins.js';
import prisma from '../../../../../lib/prisma';
import { onDatabaseClock } from '../../../../../lib/prisma/databaseClock.js';
import { publicUserInfo } from '../../../../../lib/onboarding/onboardingClaim.js';
import { CHANGED_MEANWHILE, LAST_ADMIN, MEMBERSHIPS, belongsElsewhere, changePerson, isLastAdmin, isMembershipOff, isOneOf, isOnIn } from '../../../../../lib/organization/organizationPeople.js';
import { invalidateClaimsCache } from '../../../../../lib/auth/claimsCache.js';
import { membershipRoleSlug } from '../../../../../lib/auth/workosMemberships.js';
import { switchMembershipOff, switchMembershipOn } from '../../../../../lib/users/signInAccount.js';
import { invitationService } from '../../../../../lib/users/newUsers.js';
import { OFF_BY_PLATFORM, isOffByPlatform, revokeInvitationOf, switchedOff, switchedOn } from '../../../../../lib/users/signInRecord.js';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

const query = { id: text('The person\'s number') };
/** As the form sends a name: one that is empty is kept empty */
const name = (what) => optional(text(what), { empty: '' });

const PERSON = { id: true, email: true, sub_organizationId: true, workos_user_id: true, isActive: true, info: true, organization_memberships: MEMBERSHIPS };
const UNREACHABLE = { error: 'The sign-in service could not be reached. Nothing was changed, please try again.' };
const UNFINISHED = { error: CHANGED_MEANWHILE };
const ENDED = { error: 'This membership has ended at the sign-in service, so it can\'t be switched on again here. Please contact support.' };

const YOURSELF = { error: 'You can\'t switch yourself off. Ask another admin of your organization.' };
const NAME_LOCKED = { error: 'The name of this person can\'t be changed here: they also belong to another organization' };

/** Why something isn't possible. Thrown inside a change, it undoes it */
class Refused extends Error {
  constructor(status, body) {
    super(body.error);
    this.name = 'Refused';
    Object.assign(this, { status, body });
  }
}

/**
 * Switches a membership on at the sign-in service, which comes before our records. Somebody who never signed in has none there.
 * @returns {Promise<{role: string, at: Date}|undefined>} Their role there at this moment
 */
async function switchOnAtService(req, person) {
  if (!person.workos_user_id) return;
  const { organizationId, workosOrgId } = req.orgContext;
  const at = await onDatabaseClock(prisma);
  let membership;
  try {
    membership = await switchMembershipOn(invitationService(), person.workos_user_id, workosOrgId);
  } catch (error) {
    logFailure('A membership could not be switched on at the sign-in service:', error, req);
    throw new Refused(502, UNREACHABLE);
  }
  if (!membership && isMembershipOff(person, organizationId)) throw new Refused(409, ENDED);
  if (membership) return { role: membershipRoleSlug(membership), at };
}

/**
 * Switches somebody off here: their membership, and their account too when they belong nowhere else.
 * Another organization that switches the account on again later doesn't bring them back here.
 *
 * Our records come first, and count at once. When this stops halfway, the membership is off here and on at
 * the sign-in service: a look-up more than a minute later writes that, so that the list shows it too.
 */
async function switchOffHere(req, existingUser, { data = {}, include } = {}) {
  const { organizationId, workosOrgId, userId } = req.orgContext;
  const accountId = existingUser.workos_user_id;
  if (accountId && accountId === userId) throw new Refused(400, YOURSELF);
  const { user, putBack } = await changePerson(prisma, existingUser.id, organizationId, {
    isOn: false,
    change: async (person, tx) => {
      if (await isLastAdmin(tx, person, organizationId)) throw new Refused(409, { error: LAST_ADMIN });
      return person.workos_user_id && belongsElsewhere(person, organizationId) ? data : { ...data, ...switchedOff(person) };
    },
    include
  });
  if (accountId) {
    try {
      await switchMembershipOff(invitationService(), accountId, workosOrgId);
    } catch (error) {
      logFailure('A membership could not be switched off at the sign-in service:', error, req);
      throw new Refused(502, await putBack() ? UNREACHABLE : UNFINISHED);
    } finally {
      await invalidateClaimsCache(accountId);
    }
  }
  await revokeInvitationOf(invitationService(), existingUser, workosOrgId);
  return user;
}

/** Answers with why something isn't possible */
const answering = (method) => async (req, res) => {
  try {
    return await method(req, res);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return res.status(error.status).json(error.body);
  }
};

export default createHandler({
  scope: 'admin',
  accepts: {
    GET: { query },
    PUT: {
      query,
      body: {
        isActive: optional(oneOf('Whether the person is on', [true, false]), { empty: STAYS }), // the word "false" switches nobody off
        sub_organizationId: optional(id('The sub-organization\'s number')), // none: not placed anywhere
        firstName: name('The first name'),
        lastName: name('The last name'),
        name: name('The name')
      }
    },
    DELETE: { query }
  },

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

  PUT: answering(async (req, res) => {
    const { organizationId, subOrganizationIds } = req.orgContext;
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

    // A name belongs to the account, and so to every organization of theirs. The form sends none for them
    if ([firstName, lastName, name].some((given) => given !== undefined) && (isPlacedElsewhere || belongsElsewhere(existingUser, organizationId))) {
      return res.status(409).json(NAME_LOCKED);
    }
    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (name !== undefined) updateData.name = name;

    const include = { sub_organization: { select: { id: true, title: true } } };
    const wasOff = isMembershipOff(existingUser, organizationId);
    const isSwitchedOn = isActive === true && (wasOff || !existingUser.isActive);
    let updatedUser;
    if (isSwitchedOff) {
      updatedUser = await switchOffHere(req, existingUser, { data: updateData, include });
    } else {
      const confirmed = isSwitchedOn ? await switchOnAtService(req, existingUser) : undefined;
      const changed = await changePerson(prisma, id, organizationId, {
        isOn: isSwitchedOn ? true : undefined,
        confirmed,
        change: (person) => {
          if (isActive !== true) return updateData;
          return isOffByPlatform(person) ? null : { ...updateData, ...switchedOn(person) };
        },
        include
      });
      updatedUser = changed?.user;
    }
    // Switched off in the owner console at the same moment
    if (!updatedUser) return res.status(403).json({ error: OFF_BY_PLATFORM });
    if (isSwitchedOn && existingUser.workos_user_id) await invalidateClaimsCache(existingUser.workos_user_id);

    return res.status(200).json({
      success: true,
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        email: updatedUser.email,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
        isActive: updatedUser.isActive && (isSwitchedOn || !(isSwitchedOff || wasOff)),
        sub_organization: subOrganizationIds.includes(updatedUser.sub_organizationId) ? updatedUser.sub_organization : null
      }
    });
  }),

  DELETE: answering(async (req, res) => {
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

    await switchOffHere(req, existingUser);

    return res.status(200).json({
      success: true,
      message: 'User deactivated successfully',
      user: { id: existingUser.id, email: existingUser.email, isActive: false }
    });
  })
});
