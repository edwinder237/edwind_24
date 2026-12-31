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
 * The other organizations where somebody can work: their membership there is on. A selected
 * sub-organization alone doesn't count, because nobody can work there without a membership.
 */
const otherOrganizations = (person, organizationId) => person.organization_memberships
  .filter(({ status, organization }) => status !== 'inactive' && organization.id !== organizationId)
  .map(({ organization }) => organization);

/**
 * Whether somebody has a membership in another organization that isn't deleted, on or off. Then their
 * account isn't this organization's to end: where they are off, they can be switched on again.
 * @param {Object} person - With `organization_memberships` as in MEMBERSHIPS
 */
export const belongsElsewhere = (person, organizationId) => person.organization_memberships
  .some(({ organization }) => organization.id !== organizationId && !isDeleted(organization));

/** Whether somebody can work in this organization, as far as it is up to them: neither their account nor their membership is off */
export const isOnIn = (person, organizationId) => person.isActive === true
  && !person.organization_memberships.some(({ status, organization }) => organization.id === organizationId && status === 'inactive');

/** Whether somebody is one of the organization's people: a member, on or off, or placed in it */
export async function isOneOf(db, person, { organizationId, subOrganizationIds }) {
  return subOrganizationIds.includes(person.sub_organizationId)
    || Boolean(await db.organization_memberships.findFirst({ where: { userId: person.id, organizationId }, select: { id: true } }));
}

/**
 * The members of an organization, each with why they would stay, or null for who goes:
 * 'elsewhere' or 'platformAdmin'.
 * @param {string} [userId] - Only this one: none when they are no member any more
 * @returns {Promise<Array<{person: Object, whenOff: string|null, whenDeleted: string|null}>>}
 */
export async function peopleOf(db, organizationId, userId) {
  const people = await db.user.findMany({
    where: { id: userId, deletedAt: null, organization_memberships: { some: { organizationId } } },
    select: { id: true, email: true, workos_user_id: true, isActive: true, organization_memberships: MEMBERSHIPS }
  });
  return people.map((person) => {
    const others = otherOrganizations(person, organizationId);
    const admin = isPlatformAdmin(person.workos_user_id) ? 'platformAdmin' : null;
    return {
      person,
      whenOff: others.some((one) => !isOff(one) && !isDeleted(one)) ? 'elsewhere' : admin,
      whenDeleted: belongsElsewhere(person, organizationId) ? 'elsewhere' : admin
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
  return belongsElsewhere(person, organizationId) ? 'leaves' : 'deleted';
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
 * Where somebody works in an organization: in its only sub-organization, or in the first when they
 * manage it. Otherwise none is chosen, because that would show somebody data that nobody gave them.
 */
async function placeIn(db, person, organizationId) {
  const places = await db.sub_organizations.findMany({ where: { organizationId }, orderBy: { id: 'asc' }, take: 2, select: { id: true } });
  const membership = person.organization_memberships.find(({ organization }) => organization.id === organizationId);
  return places.length === 1 || isAdmin(membership?.workos_role) ? places[0]?.id ?? null : null;
}

/** Where somebody works who can't in this organization any more */
async function newPlace(db, person, organizationId) {
  const others = otherOrganizations(person, organizationId).filter((one) => !isDeleted(one));
  const next = others.find((one) => !isOff(one)) ?? others[0];
  return next ? placeIn(db, person, next.id) : null;
}

/** Without a sub-organization the app would take them for a newcomer */
const at = (place, info) => ({ sub_organizationId: place, ...(place === null && { info: { ...info, onboardingComplete: true } }) });
const PLACED = { info: true, sub_organizationId: true, sub_organization: { select: { organizationId: true } }, organization_memberships: MEMBERSHIPS };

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
    const person = await tx.user.findUnique({ where: { id: userId }, select: PLACED });
    if (onlyIfElsewhere && !(person && belongsElsewhere(person, organizationId))) return false;
    const there = { userId, organizationId };
    const recorded = await tx.organization_memberships.findMany({ where: there, select: { workos_membership_id: true } });
    await tx.organization_memberships.deleteMany({ where: there });
    await tx.user_role_assignments.deleteMany({ where: there });
    await tx.user_permission_overrides.deleteMany({ where: there });
    if (!person) return true;
    const info = withEnded(person.info, [...endedIds, ...recorded.map((one) => one.workos_membership_id)]);
    const worksThere = person.sub_organization?.organizationId === organizationId;
    const data = worksThere ? { info, ...at(await newPlace(tx, person, organizationId), info) } : { info };
    await tx.user.update({ where: { id: userId }, data, select: { id: true } });
    return true;
  });
}

/**
 * Changes one of the organization's people, and switches their membership there on or off, both or
 * neither. Their role stays. Who is switched off works in another organization of theirs from now on,
 * and who is switched on and works nowhere works in this one.
 *
 * @param {{isOn?: boolean, change?: (person: Object) => Object|null, include?: Object}} options - Without `isOn` the
 *   membership stays as it is. `change` gets the person as they are now, and says what else changes, or null for nothing at all
 * @returns {Promise<Object|null>} The person, or null when nothing was changed
 */
export function changePerson(db, userId, organizationId, { isOn, change = () => ({}), include }) {
  return db.$transaction(async (tx) => {
    await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
    const data = change(await tx.user.findUnique({ where: { id: userId }, select: { isActive: true, info: true, workos_user_id: true } }));
    if (!data) return null;
    let moved = {};
    if (isOn !== undefined) {
      await tx.organization_memberships.updateMany({ where: { userId, organizationId }, data: { status: isOn ? 'active' : 'inactive' } });
      const person = await tx.user.findUnique({ where: { id: userId }, select: PLACED });
      const { sub_organizationId: place } = { ...person, ...data };
      if (isOn && !place) {
        moved = at(await placeIn(tx, person, organizationId), data.info ?? person.info);
      } else if (!isOn && person.sub_organization?.organizationId === organizationId && otherOrganizations(person, organizationId).some((one) => !isOff(one))) {
        moved = at(await newPlace(tx, person, organizationId), data.info ?? person.info);
      }
    }
    return tx.user.update({ where: { id: userId }, data: { ...data, ...moved }, include });
  });
}
