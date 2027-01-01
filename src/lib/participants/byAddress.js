import { isSameAddress } from '../users/addresses.js';

/**
 * The people of a sub-organization who have these addresses. New addresses are stored in small letters; older ones can
 * have capitals, and are still the same person. Of several who differ only in capitals it is the one who has the
 * address exactly, and otherwise nobody: it is never a guess.
 *
 * @param {Object} db - req.db, or in a transaction its own
 * @param {number} subOrganizationId - Found inside the signed-in organization
 * @param {string[]} addresses - In small letters
 * @param {Object} [query] - The `select` or `include` for them; a `select` needs the email
 * @returns {Promise<Map<string, Object>>} The person for each address that somebody has
 */
export async function findPeopleByAddress(db, subOrganizationId, addresses, query = {}) {
  const people = await db.participants.findMany({ ...query, where: { email: { in: addresses, mode: 'insensitive' }, sub_organization: subOrganizationId } });
  return new Map(addresses.flatMap((address) => {
    const alike = people.filter(({ email }) => isSameAddress(email, address));
    const person = alike.find(({ email }) => email === address) ?? (alike.length === 1 ? alike[0] : null);
    return person ? [[address, person]] : [];
  }));
}
