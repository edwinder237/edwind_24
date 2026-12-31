/**
 * Email addresses of people. New ones are stored in small letters; older ones can have capitals, and
 * the database takes "Sam@…" and "sam@…" for two addresses.
 */

/** An address as new ones are stored. Only A to Z: a letter that merely looks like one never becomes it. */
export const toAddress = (email) => email.trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** Whether two addresses are the same, whatever their capitals */
export const isSameAddress = (one, other) => toAddress(one) === toAddress(other);

/** The address to store for a known person: other capitals are no change, a new one gets small letters */
export const addressToKeep = (stored, given) => (isSameAddress(stored, given) ? stored : toAddress(given));

/** A filter for an address in any capitals. The database reads "_" and "%" in it as wildcards. */
export const inAnyCapitals = (email) => ({ equals: email.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' });

/**
 * The person with this address: the one who has it exactly, or else the only one who has it in other
 * capitals. When several do, nobody: it is never a guess.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {string} email
 * @param {Object} [query] - The `select` or `include` for the person
 * @returns {Promise<Object|null>}
 */
export async function findByAddress(db, email, query = {}) {
  const exact = await db.user.findUnique({ ...query, where: { email } });
  if (exact) return exact;
  const alike = (await db.user.findMany({ where: { email: inAnyCapitals(email) }, select: { id: true, email: true } }))
    .filter((user) => isSameAddress(user.email, email));
  if (alike.length > 1) console.warn(`An address matches ${alike.length} people who differ only in capitals: none was chosen`);
  return alike.length === 1 ? db.user.findUnique({ ...query, where: { id: alike[0].id } }) : null;
}
