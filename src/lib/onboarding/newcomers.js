/**
 * People who are signed in and never belonged to an organisation: they still have to do the onboarding.
 *
 * Everybody else without an organisation is not a newcomer: somebody who was removed, or whose
 * organisation is switched off or deleted. The records here decide that. An empty list of
 * memberships alone doesn't, because it can also mean that a look-up failed.
 */
import { isActiveMembership } from '../auth/workosMemberships.js';
import { onboardingOf } from './onboardingClaim.js';

/**
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {string} workosUserId - From the verified session
 * @returns {Promise<boolean>}
 */
export async function isNewcomer(db, workosUserId) {
  const user = await db.user.findUnique({
    where: { workos_user_id: workosUserId },
    select: { id: true, isActive: true, sub_organizationId: true, info: true },
  });
  if (user?.isActive !== true || user.sub_organizationId !== null) return false;

  const record = onboardingOf(user);
  if (record?.state === 'done') return false;

  // An ended membership stays in the records. Only the one of their own unfinished onboarding may be there
  const memberships = await db.organization_memberships.findMany({ where: { userId: user.id }, select: { organizationId: true } });
  if (memberships.some(({ organizationId }) => organizationId !== record?.organizationId)) return false;

  // An organisation they made that was switched off or deleted since is not theirs to go on with
  const made = { createdBy: user.id };
  const closed = await db.organizations.count({ where: { ...made, status: 'inactive' } })
    + await db.organizations.count({ where: { ...made, deletedAt: { not: null } } });
  return closed === 0;
}

/**
 * Whether this person belonged somewhere and was removed or switched off everywhere. The records here
 * decide that too: while one of them still counts, a look-up may have failed.
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {string} workosUserId - From the verified session
 * @returns {Promise<boolean>}
 */
export async function hasLeft(db, workosUserId) {
  const memberships = await db.organization_memberships.findMany({ where: { user: { workos_user_id: workosUserId } }, select: { status: true } });
  return memberships.length > 0 && !memberships.some(isActiveMembership);
}
