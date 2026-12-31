/**
 * Creating a person's first organisation (onboarding), safe against two
 * requests at once and resumable after stopping halfway.
 *
 *   checkCanOnboard        refuses a person who belongs to an organisation
 *   checkProviderMemberships  the same at the sign-in provider
 *   completeOnboarding     claims the onboarding, then runs only the steps
 *                          not yet done, checking the claim before each one
 *
 * A retry may continue only an organisation this person's onboarding made:
 * found through the record on the person's row or the marker on the
 * organisation row, and checked again (findOwnOnboardingOrganization).
 * The database client and the sign-in provider are passed in, for tests.
 */

import { AppError, ConflictError } from '../errors/index.js';
import { reasonOf } from '../users/newUsers.js';
import {
  ALREADY_MEMBER_MESSAGE,
  assertClaim,
  claimOnboarding,
  onboardingOf,
  recordProgress,
} from './onboardingClaim.js';

export const NOT_RESUMABLE_MESSAGE = 'This onboarding cannot be continued. Please contact support.';

/** 503: the sign-in provider could not be asked. */
export class ProviderUnavailableError extends AppError {
  constructor() {
    super('Sign-in service unavailable. Please try again in a moment.', 503, 'SERVICE_UNAVAILABLE');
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
  // A finished onboarding is never continued: a new one starts afresh
  if (record?.state === 'done') return null;
  let organization = null;

  if (record?.organizationId) {
    organization = await db.organizations.findUnique({ where: { id: record.organizationId } });
    if (!organization) throw new ConflictError(NOT_RESUMABLE_MESSAGE);
  } else {
    // The record may be missing (another write put back an older info):
    // look for an organisation marked as made by this person's onboarding
    const made = (await db.organizations.findMany({ where: { createdBy: user.id } }))
      .filter((org) => markerOf(org)?.userId === user.id);
    if (made.length === 0) return null;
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
 * Refuses (409) a person who belongs to an organisation, by real
 * membership: their own unfinished onboarding is the only exception.
 */
export async function checkCanOnboard(db, user, own) {
  // A finished onboarding alone does not refuse: a person whose organisation
  // is gone or who left it, with no membership anywhere, may start again
  if (user.sub_organizationId && user.sub_organizationId !== own?.subOrganization?.id) {
    throw new ConflictError(ALREADY_MEMBER_MESSAGE);
  }
  const memberships = await db.organization_memberships.findMany({
    where: { userId: user.id, status: 'active' },
    select: { organizationId: true },
  });
  if (memberships.some((m) => m.organizationId !== own?.organization?.id)) {
    throw new ConflictError(ALREADY_MEMBER_MESSAGE);
  }
}

/**
 * The same at the sign-in provider: any membership there, other than in
 * this onboarding's own organisation, refuses. If the provider cannot be
 * asked, refuse rather than create (503).
 */
export async function checkProviderMemberships(workos, workosUserId, own) {
  let memberships;
  try {
    memberships = (await workos.userManagement.listOrganizationMemberships({ userId: workosUserId }))?.data ?? [];
  } catch {
    throw new ProviderUnavailableError();
  }
  const ownProviderId = own?.organization?.workos_org_id ?? null;
  // Only an active membership elsewhere refuses; an open invitation
  // (pending) or a past one (inactive) does not
  if (memberships.some((m) => m.status === 'active' && m.organizationId !== ownProviderId)) {
    throw new ConflictError(ALREADY_MEMBER_MESSAGE);
  }
  return memberships;
}

/**
 * The person's active membership in the new provider organisation: an
 * active one is used, an inactive one reactivated, none created. A pending
 * one is not ready yet (the caller answers 503; a retry finishes).
 */
async function activeMembership(workos, workosUserId, workosOrgId, step) {
  const listed = (await workos.userManagement.listOrganizationMemberships({ userId: workosUserId }))?.data ?? [];
  let membership = listed.find((m) => m.organizationId === workosOrgId) ?? null;
  if (!membership) {
    await step();
    membership = await workos.userManagement.createOrganizationMembership({
      userId: workosUserId,
      organizationId: workosOrgId,
      roleSlug: 'admin',
    });
  } else if (membership.status === 'inactive') {
    await step();
    membership = await workos.userManagement.reactivateOrganizationMembership(membership.id);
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
 * @param {Object} args.input - { organizationName, industry, teamSize, contactEmail, selectedPlan }
 * @param {Function} [args.buildClaims] - (workosUserId, memberships) => Promise
 * @returns {Promise<{ organization: Object, subOrganization: Object, workosOrgId: string|null, membership: Object|null }>}
 */
export async function completeOnboarding({ db, workos, user, workosUserId, input, buildClaims, now = Date.now() }) {
  const { claimId, attemptId } = await claimOnboarding(db, user.id, { now });
  const step = () => assertClaim(db, user.id, claimId);
  const record = (patch, infoPatch) => recordProgress(db, user.id, claimId, patch, infoPatch);

  // Read again after the claim, and check what may be continued
  const { row } = await step();
  const own = await findOwnOnboardingOrganization(db, { ...user, ...row });
  await checkCanOnboard(db, { ...user, ...row }, own);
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
        type: 'primary',
        info: {
          industry: input.industry || null,
          contactEmail: input.contactEmail || user.email || null,
          teamSize: input.teamSize || null,
          onboardedAt: new Date(now).toISOString(),
          selectedPlan: input.selectedPlan || 'essential',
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
    if (roleCreationError instanceof ConflictError) throw roleCreationError;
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
    if (roleError instanceof ConflictError) throw roleError;
    console.error('Error assigning app role:', reasonOf(roleError));
  }

  // 6. An active membership at the provider, and its row here. Without it
  //    the person is not linked: the answer is 503 and a retry finishes it.
  if (!workosOrgId) throw new ProviderUnavailableError();
  let membership;
  try {
    membership = await activeMembership(workos, workosUserId, workosOrgId, step);
  } catch (membershipError) {
    if (membershipError instanceof ConflictError) throw membershipError;
    console.error('WorkOS membership creation error:', reasonOf(membershipError));
    throw new ProviderUnavailableError();
  }
  await step();
  await db.organization_memberships.upsert({
    where: { userId_organizationId: { userId: user.id, organizationId: organization.id } },
    create: {
      workos_membership_id: membership.id,
      userId: user.id,
      organizationId: organization.id,
      workos_role: membership.role?.slug || 'admin',
      status: 'active',
      cached_at: new Date(now),
    },
    update: { workos_membership_id: membership.id, status: 'active', cached_at: new Date(now) },
  });

  // 7. Claims for the new membership
  if (buildClaims) {
    try {
      const memberships = await workos.userManagement.listOrganizationMemberships({ userId: workosUserId });
      await buildClaims(workosUserId, memberships.data || [], []);
    } catch (claimsError) {
      console.error('Error rebuilding claims:', reasonOf(claimsError));
    }
  }

  // 8. Link the person, only from no sub-organisation (or this one), and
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
