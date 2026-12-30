import prisma from '../prisma.js';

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
  const person = await prisma.user.findUnique({
    where: { workos_user_id: req.orgContext.userId },
    select: { firstName: true, lastName: true, name: true }
  });
  if (!person) return null;
  const fullName = [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
  return [fullName, person.name].find((name) => name && !name.includes('@') && name !== PLACEHOLDER) || null;
}
