import { isOff } from './organizationState.js';

/** Which organizations somebody belongs to, for a `where`. `userId` is the person's DB id */
export const ofPerson = (userId) => ({ organization_memberships: { some: { userId, status: 'active' } } });

/**
 * Every organization that somebody belongs to and that is on, for the rules about their sign-in (auth/signIns.js).
 * With an organization selected, getOrganizationContext brings them along.
 */
export async function organizationsOf(db, userId) {
  const organizations = await db.organizations.findMany({ where: ofPerson(userId), select: { id: true, status: true, deletedAt: true, info: true } });
  return organizations.filter((one) => !isOff(one));
}
