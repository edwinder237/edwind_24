import prisma from '../prisma.js';

/**
 * The signed-in person's name, for a history that shows who did something. It comes from
 * their own account, never from the request.
 *
 * @param {Object} req - Request with req.orgContext
 * @returns {Promise<string|null>} First and last name, else the account's name or email
 */
export async function signedInName(req) {
  const person = await prisma.user.findUnique({
    where: { workos_user_id: req.orgContext.userId },
    select: { firstName: true, lastName: true, name: true, email: true }
  });
  if (!person) return null;
  return [person.firstName, person.lastName].filter(Boolean).join(' ').trim() || person.name || person.email || null;
}
