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
import { CLOCKS_DIFFER_MS, onDatabaseClock } from '../prisma/databaseClock.js';
import { isPlatformAdmin } from '../auth/platformAdmins.js';
import { lowerRole } from '../auth/policyMap.js';
import { isAdmin } from '../auth/roleNormalization.js';
import { isActiveMembership } from '../auth/workosMemberships.js';
import { isDeleted, isOff } from './organizationState.js';
import { movedTo, placeIn, withoutOldPlaces } from './personPlace.js';

const ORGANIZATION = { select: { id: true, status: true, deletedAt: true, info: true } };
export const MEMBERSHIPS = { orderBy: { createdAt: 'asc' }, select: { workos_membership_id: true, workos_role: true, status: true, organization: ORGANIZATION } };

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

/** Whether somebody's membership in this organization is there and off */
export const isMembershipOff = (person, organizationId) => person.organization_memberships
  .some(({ status, organization }) => organization.id === organizationId && status === 'inactive');

/** Whether somebody can work in this organization, as far as it is up to them: neither their account nor their membership is off */
export const isOnIn = (person, organizationId) => person.isActive === true && !isMembershipOff(person, organizationId);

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

/** Where somebody works who can't in this organization any more */
async function newPlace(db, person, organizationId) {
  const others = otherOrganizations(person, organizationId).filter((one) => !isDeleted(one));
  const next = others.find((one) => !isOff(one)) ?? others[0];
  return next ? { place: await placeIn(db, person, next.id), organizationId: next.id } : { place: null };
}

/** What personPlace.js needs to know of a person */
export const PLACED = { info: true, sub_organizationId: true, sub_organization: { select: { organizationId: true } }, organization_memberships: MEMBERSHIPS };

/**
 * Ends one person's membership in an organization, with their role and rights there. The rest of
 * their account stays. The person is held first, so two of these take turns. That it ended is noted,
 * so that nobody who asked the sign-in service before writes it again.
 *
 * @param {{onlyIfElsewhere?: boolean, endedIds?: string[]}} [options] - `onlyIfElsewhere`: changes nothing when
 *   they belong nowhere else by now. `endedIds`: what was ended at the sign-in service
 * @returns {Promise<boolean>} Whether they left
 */
export async function leaveOrganization(db, userId, organizationId, { onlyIfElsewhere = false, endedIds = [] } = {}) {
  const now = await onDatabaseClock(db);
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
    const info = withEnded(person.info, [...endedIds, ...recorded.map((one) => one.workos_membership_id)], now);
    const worksThere = person.sub_organization?.organizationId === organizationId;
    const leaver = { ...person, organization_memberships: person.organization_memberships.filter(({ organization }) => organization.id !== organizationId) };
    const data = worksThere ? movedTo(leaver, await newPlace(tx, leaver, organizationId), info) : { info: withoutOldPlaces(leaver, info) };
    await tx.user.update({ where: { id: userId }, data, select: { id: true } });
    return true;
  });
}

export const CHANGED_MEANWHILE = 'The sign-in service could not be reached, and this person was changed meanwhile. Please look at the list again.';
export const LAST_ADMIN = 'This is the only admin who is on. Make somebody else an admin first.';

/**
 * Whether this person is an admin who is on, and the organization's only one. Only for who holds the
 * organization: otherwise two admins could switch each other off at the same moment.
 */
export async function isLastAdmin(tx, person, organizationId) {
  const isAdminHere = person.organization_memberships.some(({ workos_role: role, organization }) => organization.id === organizationId && isAdmin(role));
  if (!isAdminHere || !isOnIn(person, organizationId)) return false;
  const others = await tx.organization_memberships.findMany({
    where: { organizationId, userId: { not: person.id }, status: { not: 'inactive' }, user: { isActive: true, deletedAt: null } },
    select: { workos_role: true }
  });
  return !others.some(({ workos_role: role }) => isAdmin(role));
}

/** Whether they are placed nowhere, or in another organization where their membership is off: they can't work there */
const hasNoPlace = (person, place, organizationId) => {
  const placedAt = person.sub_organization?.organizationId;
  return !place || (place === person.sub_organizationId && placedAt !== organizationId && isMembershipOff(person, placedAt));
};

/**
 * Somebody goes to work in one of their organizations, where the caller has checked that they may: in this
 * sub-organization of it, or else where they worked there before (personPlace.js).
 * @param {string} accountId - Their account at the sign-in service
 * @param {number} [subOrganizationId]
 * @returns {Promise<{place: number|null}|null>} Null without a membership there that is on, also since a moment ago. Who
 *   has one in their claims has it in here too: the claims count only what is recorded (claimsBuilder.js, asRecorded)
 */
export async function workIn(db, accountId, organizationId, subOrganizationId) {
  const where = { workos_user_id: accountId };
  return db.$transaction(async (tx) => {
    await tx.user.updateMany({ where, data: where });
    const person = await tx.user.findUnique({ where, select: PLACED });
    if (!person?.organization_memberships.some((one) => one.organization.id === organizationId && isActiveMembership(one))) return null;
    const isThere = person.sub_organization?.organizationId === organizationId;
    const place = subOrganizationId ?? (isThere ? person.sub_organizationId : await placeIn(tx, person, organizationId));
    await tx.user.update({ where, data: movedTo(person, { place, organizationId }), select: { id: true } });
    return { place };
  });
}

/** Who changes a person's app role or invites them holds the person: these take turns. Their record doesn't change by it */
export const holdPerson = (tx, id) => tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${id} FOR UPDATE`;

/** Who takes an admin away holds the organization: these take turns, and the later one sees who is left */
const holdOrganization = (tx, id) => tx.organizations.updateMany({ where: { id }, data: { id } });

const fieldsOf = (record, fields) => Object.fromEntries(Object.keys(fields).map((name) => [name, record[name]]));
const SINCE = 'updatedAt'; // moves with every write, by the database's clock where the role or the status is written

/**
 * Changes one of the organization's people, and switches their membership there on or off, both or
 * neither. Who is switched off works in another organization of theirs from now on,
 * and who is switched on and can work nowhere works in this one.
 *
 * Nothing outside is asked in here, because others wait for these rows meanwhile. Switching off comes
 * before the sign-in service: from then on nobody gets in by the membership, whatever the service lists.
 * When the service fails, `putBack` undoes it.
 *
 * @param {Object} options
 * @param {boolean} [options.isOn] - Without it the membership stays as it is
 * @param {{role: string, at: Date}|null} [options.confirmed] - For who is switched on: their role at the sign-in service,
 *   and when it was asked, by the database's clock. It can have changed there while they were off. A role that was given here since stays
 * @param {(person: Object, tx: Object) => Promise<Object|null>|Object|null} [options.change] - Gets the person as they
 *   are now, and says what else changes, or null for nothing at all. What it throws undoes everything
 * @returns {Promise<{user: Object, putBack: () => Promise<boolean>}|null>} Null when nothing was changed. `putBack` does
 *   nothing, and says false, when the person, their membership or their organization was changed since
 */
export async function changePerson(db, userId, organizationId, { isOn, confirmed, change = () => ({}), include }) {
  const there = { userId, organizationId };
  const now = isOn === undefined ? undefined : await onDatabaseClock(db);
  return db.$transaction(async (tx) => {
    if (isOn === false) await holdOrganization(tx, organizationId);
    const isMember = { where: there, select: { id: true, status: true, [SINCE]: true } };
    await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
    const person = await tx.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true, workos_user_id: true, name: true, firstName: true, lastName: true, ...PLACED } });
    const membership = await tx.organization_memberships.findFirst(isMember);
    const data = await change(person, tx);
    if (!data) return null;
    if (isOn !== undefined) await tx.organization_memberships.updateMany({ where: there, data: { status: isOn ? 'active' : 'inactive', [SINCE]: now } });
    if (isOn && confirmed?.role) await tx.organization_memberships.updateMany({ where: { ...there, cached_at: { lte: new Date(confirmed.at - CLOCKS_DIFFER_MS) } }, data: { workos_role: confirmed.role, cached_at: confirmed.at, [SINCE]: now } });
    let moved = {};
    // Also when it is only the account that comes on: it can have gone off a moment ago
    if (isOn || (data.isActive && !person.isActive)) {
      const { sub_organizationId: place } = { ...person, ...data };
      if (hasNoPlace(person, place, organizationId)) moved = movedTo(person, { place: await placeIn(tx, person, organizationId), organizationId }, data.info);
    } else if (isOn === false && person.sub_organization?.organizationId === organizationId && otherOrganizations(person, organizationId).some((one) => !isOff(one))) {
      moved = movedTo({ ...person, ...data }, await newPlace(tx, person, organizationId), data.info ?? person.info);
    }
    const written = { ...data, ...moved };
    const user = await tx.user.update({ where: { id: userId }, data: written, include });
    const after = await tx.organization_memberships.findFirst(isMember);

    const putBack = async () => {
      const backAt = await onDatabaseClock(db);
      return db.$transaction(async (later) => {
        await holdOrganization(later, organizationId);
        const organization = await later.organizations.findUnique({ where: { id: organizationId }, select: { status: true, deletedAt: true } });
        if (!organization || isOff(organization)) return false;
        const { count } = await later.user.updateMany({ where: { id: userId, [SINCE]: user[SINCE] }, data: fieldsOf(person, written) });
        if (!count) return false;
        if (!membership) return true;
        const back = await later.organization_memberships.updateMany({ where: { id: membership.id, [SINCE]: after[SINCE] }, data: { status: membership.status, [SINCE]: backAt } });
        if (!back.count) throw new ChangedSince();
        return true;
      }).catch((error) => { if (error instanceof ChangedSince) return false; throw error; });
    };
    return { user, putBack };
  });
}

/** Undoes the half of a put-back that was written already */
class ChangedSince extends Error {
  constructor() {
    super('Changed since');
    this.name = 'ChangedSince';
  }
}

/**
 * Gives one of the organization's people a role that may do less. As in changePerson it counts at once, before the
 * sign-in service is asked, and `putBack` undoes it.
 *
 * Call `confirm` after the service was asked: somebody can have given them another role meanwhile, and the service can
 * have carried out this one last. The lower of the two counts then, so our row never says more than the service.
 * @returns {Promise<{putBack: () => Promise<boolean>, confirm: () => Promise<void>}|null>} Null when it would leave the organization without an admin
 *   who is on. `putBack` does nothing, and says false, when the membership was changed since
 */
export async function lowerRoleOf(db, userId, organizationId, role) {
  const isMember = { where: { userId, organizationId }, select: { id: true, workos_role: true, cached_at: true, [SINCE]: true } };
  const now = await onDatabaseClock(db);
  return db.$transaction(async (tx) => {
    await holdOrganization(tx, organizationId);
    const person = await tx.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true, organization_memberships: MEMBERSHIPS } });
    if (await isLastAdmin(tx, person, organizationId)) return null;
    const before = await tx.organization_memberships.findFirst(isMember);
    if (!before) return { putBack: async () => true, confirm: async () => {} };
    await tx.organization_memberships.updateMany({ where: { id: before.id }, data: { workos_role: role, cached_at: now, [SINCE]: now } });
    const after = await tx.organization_memberships.findFirst(isMember);
    const putBack = async () => (await db.organization_memberships.updateMany({
      where: { id: before.id, [SINCE]: after?.[SINCE] },
      data: { workos_role: before.workos_role, cached_at: before.cached_at, [SINCE]: await onDatabaseClock(db) } // as old as it was, so it gives no more than before
    })).count > 0;
    const confirm = async () => {
      const later = await onDatabaseClock(db);
      await db.$transaction(async (tx) => {
        // Written first, so that the row is held, and also when the role stays: who read it before writes nothing then
        await tx.organization_memberships.updateMany({ where: { id: before.id }, data: { cached_at: later, [SINCE]: later } });
        const current = await tx.organization_memberships.findFirst(isMember);
        if (current && lowerRole(current.workos_role, role) !== current.workos_role) {
          await tx.organization_memberships.updateMany({ where: { id: current.id }, data: { workos_role: role, [SINCE]: later } });
        }
      });
    };
    return { putBack, confirm };
  });
}
