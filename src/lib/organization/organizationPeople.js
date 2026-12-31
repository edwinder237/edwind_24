/**
 * What happens to an organization's people when it is switched off or deleted.
 *
 * They go with it, except the ones who also belong to another organization: one that is on (when it
 * is switched off) or one that isn't deleted (when it is deleted). A platform admin always stays.
 *
 * The organization is closed first, and only then its people are read. Of two organizations that go
 * at the same moment, the later one then sees that the other is gone too, and nobody is kept by both.
 */

import { withEnded } from '../auth/endedMemberships.js';
import { isPlatformAdmin } from '../auth/platformAdmins.js';
import { isAdmin } from '../auth/roleNormalization.js';
import { isDeleted, isOff } from './organizationState.js';

const ORGANIZATION = { select: { id: true, status: true, deletedAt: true, info: true } };
export const MEMBERSHIPS = { orderBy: { createdAt: 'asc' }, select: { workos_role: true, status: true, organization: ORGANIZATION } };

/**
 * The other organizations somebody is a member of; an ended membership is none. A selected
 * sub-organization alone doesn't count, because nobody can work there without a membership.
 */
const otherOrganizations = (person, organizationId) => person.organization_memberships
  .filter(({ status, organization }) => status !== 'inactive' && organization.id !== organizationId)
  .map(({ organization }) => organization);

/**
 * The members of an organization, each with why they would stay, or null for who goes:
 * 'elsewhere' or 'platformAdmin'.
 * @returns {Promise<Array<{person: Object, whenOff: string|null, whenDeleted: string|null}>>}
 */
export async function peopleOf(db, organizationId) {
  const people = await db.user.findMany({
    where: { deletedAt: null, organization_memberships: { some: { organizationId } } },
    select: { id: true, email: true, workos_user_id: true, isActive: true, organization_memberships: MEMBERSHIPS }
  });
  return people.map((person) => {
    const others = otherOrganizations(person, organizationId);
    const admin = isPlatformAdmin(person.workos_user_id) ? 'platformAdmin' : null;
    return {
      person,
      whenOff: others.some((one) => !isOff(one) && !isDeleted(one)) ? 'elsewhere' : admin,
      whenDeleted: others.some((one) => !isDeleted(one)) ? 'elsewhere' : admin
    };
  });
}

/**
 * What "Delete User" does with one person of an organization: 'refused' for a platform admin,
 * 'leaves' for who also belongs to another organization and keeps the account, or 'deleted'.
 * @param {Object} person - With `workos_user_id` and `organization_memberships` as in MEMBERSHIPS
 */
export function whenRemoved(person, organizationId) {
  if (isPlatformAdmin(person.workos_user_id)) return 'refused';
  return otherOrganizations(person, organizationId).some((one) => !isDeleted(one)) ? 'leaves' : 'deleted';
}

const count = (reasons) => ({
  go: reasons.filter((reason) => reason === null).length,
  elsewhere: reasons.filter((reason) => reason === 'elsewhere').length,
  platformAdmins: reasons.filter((reason) => reason === 'platformAdmin').length
});

/** How many people go and how many stay. Somebody who is off already is not switched off again. */
export const countPeople = (people) => ({
  whenOff: count(people.filter(({ person }) => person.isActive).map(({ whenOff }) => whenOff)),
  whenDeleted: count(people.map(({ whenDeleted }) => whenDeleted))
});

/**
 * Where somebody works after their organization was deleted: in the only sub-organization of another
 * one, or in the first when they manage it. Otherwise none is chosen, because that would show
 * somebody data that nobody gave them.
 */
async function newPlace(db, person, organizationId) {
  const others = otherOrganizations(person, organizationId).filter((one) => !isDeleted(one));
  const next = others.find((one) => !isOff(one)) ?? others[0];
  if (!next) return null;
  const places = await db.sub_organizations.findMany({ where: { organizationId: next.id }, orderBy: { id: 'asc' }, take: 2, select: { id: true } });
  const membership = person.organization_memberships.find(({ organization }) => organization.id === next.id);
  return places.length === 1 || isAdmin(membership?.workos_role) ? places[0]?.id ?? null : null;
}

/**
 * Ends one person's membership in an organization, with their role and rights there. The rest of
 * their account stays. The person is held first, so two of these take turns. That it ended is noted,
 * so that nobody who asked the sign-in service before writes it again.
 *
 * @param {{onlyIfElsewhere?: boolean, endedIds?: string[]}} [options] - `onlyIfElsewhere`: changes nothing when
 *   they belong nowhere else by now. `endedIds`: what was ended at the sign-in service
 * @returns {Promise<boolean>} Whether they left
 */
export function leaveOrganization(db, userId, organizationId, { onlyIfElsewhere = false, endedIds = [] } = {}) {
  return db.$transaction(async (tx) => {
    await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
    const person = await tx.user.findUnique({ where: { id: userId }, select: { info: true, sub_organization: { select: { organizationId: true } }, organization_memberships: MEMBERSHIPS } });
    if (onlyIfElsewhere && !(person && otherOrganizations(person, organizationId).some((one) => !isDeleted(one)))) return false;
    const there = { userId, organizationId };
    const recorded = await tx.organization_memberships.findMany({ where: there, select: { workos_membership_id: true } });
    await tx.organization_memberships.deleteMany({ where: there });
    await tx.user_role_assignments.deleteMany({ where: there });
    await tx.user_permission_overrides.deleteMany({ where: there });
    if (!person) return true;
    const info = withEnded(person.info, [...endedIds, ...recorded.map((one) => one.workos_membership_id)]);
    const worksThere = person.sub_organization?.organizationId === organizationId;
    const place = worksThere ? await newPlace(tx, person, organizationId) : null;
    await tx.user.update({
      where: { id: userId },
      // Without a sub-organization the app would take them for a newcomer
      data: worksThere ? { sub_organizationId: place, info: { ...info, ...(place === null && { onboardingComplete: true }) } } : { info },
      select: { id: true }
    });
    return true;
  });
}
