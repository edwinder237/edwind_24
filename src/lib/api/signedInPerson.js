import prisma from '../prisma.js';
import { logFailure } from '../errors/errorLog.js';

// What an account is called before its person has given a name
const PLACEHOLDER = 'WorkOS User';

/**
 * The signed-in person's name, for a history that shows who did something. It comes from
 * their own account, never from the request.
 *
 * Everyone who can open the history sees it, so it is never an email address: an account
 * without a name can hold the address in its name field, and that does not count as a name.
 *
 * @param {Object} req - Request with req.orgContext
 * @returns {Promise<string|null>} The name, or null when the account has none
 */
export async function signedInName(req) {
  let person;
  try {
    person = await prisma.user.findUnique({
      where: { workos_user_id: req.orgContext.userId },
      select: { firstName: true, lastName: true, name: true }
    });
  } catch (error) {
    // The change itself is saved by now: a history without a name is better than an error
    logFailure('Could not read the signed-in person\'s name:', error);
  }
  if (!person) return null;
  const fullName = [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
  return [fullName, person.name].find((name) => name && !name.includes('@') && name !== PLACEHOLDER) || null;
}

/**
 * The signed-in person's account: its number, for what they make or own.
 *
 * @param {Object} req - Request with req.orgContext
 * @returns {Promise<{ id: string }|null>} null when there is no account here for who signed in
 */
export const signedInPerson = (req) => prisma.user.findUnique({ where: { workos_user_id: req.orgContext.userId }, select: { id: true } });

/**
 * A person who works in the signed-in organization, by the number of their account.
 *
 * @param {Object} req - Request with req.orgContext
 * @param {string} id
 * @returns {Promise<{ id: string, name: string, email: string }|null>}
 */
export const findColleague = (req, id) => prisma.user.findFirst({
  where: { id, sub_organizationId: { in: req.orgContext.subOrganizationIds } },
  select: { id: true, name: true, email: true }
});

/**
 * The signed-in person's account, when a session that changes has to go to a calendar of theirs as well.
 *
 * @param {Object} req - Request with req.orgContext
 * @returns {Promise<{ id: string }|null>} null when no calendar is connected, or each one has to be connected again
 */
export function whoHasCalendar(req) {
  const connected = { isActive: true, OR: [{ lastSyncError: null }, { lastSyncError: { not: { contains: 'invalid_grant' } } }] };
  return prisma.user.findFirst({
    where: { workos_user_id: req.orgContext.userId, calendar_integrations: { some: connected } },
    select: { id: true }
  });
}
