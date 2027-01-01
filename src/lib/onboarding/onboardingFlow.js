/**
 * Creating a person's first organisation, safe against two requests at once
 * and resumable after stopping halfway. The same steps for both ways in: a
 * sign-up (signup/complete) and somebody who is signed in without an
 * organisation (onboarding/complete).
 *
 *   checkCanOnboard        refuses a person who belongs to an organisation
 *   checkProviderMemberships  the same at the sign-in provider
 *   completeOnboarding     claims the onboarding, checks both, then runs only
 *                          the steps not yet done, checking the claim before
 *                          each one. Only the last step marks it as done
 *
 * A retry may continue only an organisation this person's onboarding made:
 * found through the record on the person's row or the marker on the
 * organisation row, and checked again (findOwnOnboardingOrganization).
 * The database client and the sign-in provider are passed in, for tests.
 */

import { listMemberships } from '../auth/workosMemberships.js';
import { AppError, ConflictError } from '../errors/index.js';
import { reasonOf } from '../users/newUsers.js';
import {
  ALREADY_MEMBER_MESSAGE,
  assertClaim,
  claimOnboarding,
  NOT_RESUMABLE_MESSAGE,
  onboardingOf,
  recordProgress,
  releaseClaim,
} from './onboardingClaim.js';
import { onDatabaseClock } from '../prisma/databaseClock.js';
import { changeOrganization } from '../organization/changeOrganization.js';
import { createStartingSubscription } from './onboardingFinish.js';

/** 503: the sign-in provider could not be asked. */
export class ProviderUnavailableError extends AppError {
  constructor() {
    super('Sign-in service unavailable. Please try again in a moment.', 503, 'SERVICE_UNAVAILABLE');
    this.name = 'ProviderUnavailableError';
  }
}

const markerOf = (organization) => {
  const marker = organization?.info?.createdByOnboarding;
  return marker && typeof marker === 'object' ? marker : null;
};

/**
 * The organisation this person's onboarding made earlier and did not
 * finish, checked: made by this person's onboarding, carrying the recorded
 * provider id, the recorded sub-organisation inside it, and no other person
 * or membership in it. Null when there is none.
 * @throws {ConflictError} when a recorded organisation fails the checks
 */
export async function findOwnOnboardingOrganization(db, user) {
  const record = onboardingOf(user);
  // A finished onboarding is never continued
  if (record?.state === 'done') return null;
  let organization = null;

  if (record?.organizationId) {
    organization = await db.organizations.findUnique({ where: { id: record.organizationId } });
    if (!organization) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  } else {
    // The record may be missing (another write put back an older info):
    // look for an organisation marked as made by this person's onboarding.
    // A finished one is not opened again this way, and there is no second one
    const made = (await db.organizations.findMany({ where: { createdBy: user.id } }))
      .filter((org) => markerOf(org)?.userId === user.id);
    if (made.length === 0) return null;
    if (made.some((org) => markerOf(org).finished)) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
    const sameAttempt = made.filter((org) => record?.attemptId && markerOf(org).attemptId === record.attemptId);
    organization = sameAttempt[0] ?? (made.length === 1 ? made[0] : null);
    if (!organization) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  }

  // Made by this person's onboarding, with the recorded provider id
  const marker = markerOf(organization);
  if (!marker || marker.userId !== user.id || organization.createdBy !== user.id) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  if (record?.workosOrgId && organization.workos_org_id !== record.workosOrgId) throw new ConflictError(NOT_RESUMABLE_MESSAGE);

  // The recorded sub-organisation is inside it
  const subOrganizations = await db.sub_organizations.findMany({ where: { organizationId: organization.id } });
  let subOrganization = null;
  if (record?.subOrganizationId) {
    subOrganization = subOrganizations.find((sub) => sub.id === record.subOrganizationId) ?? null;
    if (!subOrganization) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  } else {
    subOrganization = subOrganizations[0] ?? null;
  }

  // Nobody else is in it
  const subIds = subOrganizations.map((sub) => sub.id);
  const otherPeople = subIds.length === 0 ? 0 : await db.user.count({
    where: { sub_organizationId: { in: subIds }, NOT: { id: user.id } },
  });
  const otherMemberships = await db.organization_memberships.count({
    where: { organizationId: organization.id, NOT: { userId: user.id } },
  });
  if (otherPeople > 0 || otherMemberships > 0) throw new ConflictError(NOT_RESUMABLE_MESSAGE);

  return { organization, subOrganization };
}

/**
 * Refuses (409) a person who belongs to an organisation, or did, by real
 * membership: their own unfinished onboarding is the only exception.
 */
export async function checkCanOnboard(db, user, own) {
  if (user.sub_organizationId && user.sub_organizationId !== own?.subOrganization?.id) {
    throw new ConflictError(ALREADY_MEMBER_MESSAGE);
  }
  const elsewhere = (await db.organization_memberships.findMany({
    where: { userId: user.id },
    select: { organizationId: true, status: true },
  })).filter((m) => m.organizationId !== own?.organization?.id);
  refuseMemberships(elsewhere);
}

/** An active membership refuses, and so does one that was ended: who was removed doesn't start again by themselves */
function refuseMemberships(elsewhere) {
  if (elsewhere.some((m) => m.status === 'active')) throw new ConflictError(ALREADY_MEMBER_MESSAGE);
  if (elsewhere.some((m) => m.status === 'inactive')) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
}

/**
 * The same at the sign-in provider. An open invitation there (pending) does
 * not refuse. If the provider cannot be asked, refuse rather than create (503).
 */
export async function checkProviderMemberships(workos, workosUserId, ownProviderId) {
  let memberships;
  try {
    memberships = await listMemberships(workos, workosUserId);
  } catch (error) {
    console.error('WorkOS membership look-up error:', reasonOf(error));
    throw new ProviderUnavailableError();
  }
  refuseMemberships(memberships.filter((m) => m.organizationId !== ownProviderId));
  return memberships;
}

/**
 * The person's active membership in their new provider organisation: the
 * one from an earlier try, or a new one. One that was ended there, or taken
 * away (`known`: we have a row of it, the provider has none) is never given
 * back. The provider decides: our row only follows it.
 */
async function activeMembership({ workos, workosUserId, workosOrgId, listed, known, step }) {
  let membership = listed.find((m) => m.organizationId === workosOrgId);
  if (membership ? membership.status !== 'active' : known) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  if (!membership) {
    await step();
    membership = await workos.userManagement.createOrganizationMembership({
      userId: workosUserId,
      organizationId: workosOrgId,
      roleSlug: 'admin',
    });
  }
  if (membership?.status !== 'active') throw new Error('Membership not active yet');
  return membership;
}

/**
 * Claims the onboarding and creates (or finishes) the person's organisation.
 * @param {Object} args
 * @param {Object} args.db - Prisma client
 * @param {Object} args.workos - WorkOS client
 * @param {Object} args.user - The person's row
 * @param {string} args.workosUserId
 * @param {Object} args.input - { organizationName, isIndividual, industry, teamSize, contactEmail, planId }
 * @param {string} args.reason - What the subscription's history says
 * @param {Function} [args.buildClaims] - (workosUserId, memberships, askedAt) => Promise
 * @param {number} [args.until] - No step starts after this moment: the person can try again, and it goes on from there
 * @returns {Promise<{ organization: Object, subOrganization: Object, workosOrgId: string|null, membership: Object|null }>}
 */
export async function completeOnboarding({ db, user, now = Date.now(), ...args }) {
  const claim = await claimOnboarding(db, user.id, { now });
  try {
    return await runSteps({ db, user, now, ...args, ...claim });
  } catch (error) {
    await releaseClaim(db, user.id, claim.claimId);
    throw error;
  }
}

async function runSteps({ db, workos, user, workosUserId, input, reason, buildClaims, now, until = Infinity, claimId, attemptId }) {
  const step = () => {
    if (Date.now() > until) throw new ProviderUnavailableError();
    return assertClaim(db, user.id, claimId);
  };
  const record = (patch, infoPatch) => recordProgress(db, user.id, claimId, patch, infoPatch);

  // Read after the claim, so that nothing changes in between: what may be
  // continued, and that the person belongs nowhere else
  const { row } = await step();
  const own = await findOwnOnboardingOrganization(db, { ...user, ...row });
  await checkCanOnboard(db, { ...user, ...row }, own);
  const listed = await checkProviderMemberships(workos, workosUserId, own?.organization?.workos_org_id ?? null);
  const name = input.organizationName.trim();

  // 1. The organisation at the sign-in provider (one per attempt: the key
  //    stays the same across a takeover)
  let workosOrgId = own?.organization?.workos_org_id ?? onboardingOf(row)?.workosOrgId ?? null;
  if (!workosOrgId) {
    await step();
    try {
      const created = await workos.organizations.createOrganization(
        { name, domainData: [] },
        { idempotencyKey: `edwind-onboarding-${attemptId}` }
      );
      workosOrgId = created?.id ?? null;
    } catch (workosError) {
      console.error('WorkOS organization creation error:', reasonOf(workosError));
    }
    if (workosOrgId) await record({ workosOrgId });
  }

  // 2. The organisation here, marked as made by this onboarding
  let organization = own?.organization ?? null;
  if (!organization) {
    await step();
    organization = await db.organizations.create({
      data: {
        title: name,
        description: null,
        workos_org_id: workosOrgId,
        createdBy: user.id,
        updatedby: user.id,
        published: true,
        status: 'active',
        type: input.isIndividual ? 'individual' : 'primary',
        info: {
          industry: input.industry || null,
          contactEmail: input.contactEmail || user.email || null,
          teamSize: input.isIndividual ? '1' : (input.teamSize || null),
          onboardedAt: new Date(now).toISOString(),
          selectedPlan: input.planId,
          isIndividual: Boolean(input.isIndividual),
          createdByOnboarding: { userId: user.id, attemptId },
        },
      },
    });
  } else if (!organization.workos_org_id && workosOrgId) {
    await step();
    organization = await db.organizations.update({ where: { id: organization.id }, data: { workos_org_id: workosOrgId } });
  }
  await record({ organizationId: organization.id });

  // 3. Its sub-organisation
  let subOrganization = own?.subOrganization ?? null;
  if (!subOrganization) {
    await step();
    subOrganization = await db.sub_organizations.create({
      data: {
        title: name,
        description: `Primary sub-organization for ${name}`,
        organizationId: organization.id,
        createdBy: user.id,
        updatedby: user.id,
      },
    });
  }
  await record({ subOrganizationId: subOrganization.id });

  // 4. Default participant role
  try {
    const existingRole = await db.sub_organization_participant_role.findFirst({
      where: { sub_organizationId: subOrganization.id, isSystemDefault: true },
      select: { id: true },
    });
    if (!existingRole) {
      await step();
      await db.sub_organization_participant_role.create({
        data: {
          title: 'Learner',
          description: 'Default participant role',
          sub_organizationId: subOrganization.id,
          isActive: true,
          isSystemDefault: true,
          createdBy: user.id,
        },
      });
    }
  } catch (roleCreationError) {
    if (roleCreationError instanceof AppError) throw roleCreationError;
    console.error('Error creating default participant role:', reasonOf(roleCreationError));
  }

  // 5. App role in the organisation
  try {
    const trainingManagerRole = await db.system_roles.findUnique({ where: { slug: 'training_manager' } });
    if (trainingManagerRole) {
      const assigned = await db.user_role_assignments.findFirst({
        where: { userId: user.id, organizationId: organization.id },
        select: { id: true },
      });
      if (!assigned) {
        await step();
        await db.user_role_assignments.create({
          data: { userId: user.id, organizationId: organization.id, roleId: trainingManagerRole.id, assignedBy: user.id, isActive: true },
        });
      }
    }
  } catch (roleError) {
    if (roleError instanceof AppError) throw roleError;
    console.error('Error assigning app role:', reasonOf(roleError));
  }

  // 6. The starting subscription, one per organisation
  await step();
  await createStartingSubscription(db, { organizationId: organization.id, planId: input.planId, userId: user.id, reason, now });

  // 7. An active membership at the provider, and its row here. Without it
  //    the person is not linked: the answer is 503 and a retry finishes it.
  if (!workosOrgId) throw new ProviderUnavailableError();
  const known = await db.organization_memberships.count({ where: { userId: user.id, organizationId: organization.id } }) > 0;
  let membership;
  try {
    membership = await activeMembership({ workos, workosUserId, workosOrgId, listed, known, step });
  } catch (membershipError) {
    if (membershipError instanceof AppError) throw membershipError;
    console.error('WorkOS membership creation error:', reasonOf(membershipError));
    throw new ProviderUnavailableError();
  }
  await step();
  const [cached_at, updatedAt] = [await onDatabaseClock(db, now), await onDatabaseClock(db)];
  await db.organization_memberships.upsert({
    where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
    create: {
      workos_membership_id: membership.id,
      userId: user.id,
      organizationId: organization.id,
      workos_role: membership.role?.slug || 'admin',
      status: 'active',
      cached_at,
      updatedAt,
    },
    update: { workos_membership_id: membership.id, workos_role: membership.role?.slug || 'admin', status: 'active', cached_at, updatedAt },
  });

  // 8. Claims for the new membership
  if (buildClaims) {
    try {
      await buildClaims(workosUserId, [...listed.filter((m) => m.id !== membership.id), membership], now);
    } catch (claimsError) {
      console.error('Error rebuilding claims:', reasonOf(claimsError));
    }
  }

  // 9. The organisation says itself that it is finished
  await step();
  const isMarked = await changeOrganization(db, { id: organization.id }, ({ info }) => ({
    info: { ...info, createdByOnboarding: { ...info.createdByOnboarding, finished: true } },
  }));
  if (!isMarked) throw new ConflictError(NOT_RESUMABLE_MESSAGE);

  // 10. Link the person, only from no sub-organisation (or this one), and
  //    mark the onboarding done in the same write
  for (let attempt = 0; ; attempt += 1) {
    const { row: current, record: currentRecord } = await step();
    const { count } = await db.user.updateMany({
      where: { id: user.id, updatedAt: current.updatedAt, OR: [{ sub_organizationId: null }, { sub_organizationId: subOrganization.id }] },
      data: {
        sub_organizationId: subOrganization.id,
        info: {
          ...(current.info || {}),
          onboardingComplete: true,
          onboardedAt: new Date(now).toISOString(),
          onboarding: { ...currentRecord, state: 'done' },
        },
      },
    });
    if (count === 1) break;
    if (attempt >= 2) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  }

  return { organization, subOrganization, workosOrgId, membership };
}
