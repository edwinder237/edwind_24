/**
 * Changes an organization as it is at that very moment: the row is held first,
 * then read, then written. `info` is one field that several screens keep their
 * own values in, so a change must never start from what was read earlier.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {Object} where - The organization by its id, and what it must still be
 * @param {(organization: { status: string|null, info: Object }) => Object} change - What to store
 * @param {(tx: Object) => Promise<void>} [also] - What belongs to the change; when it fails, nothing is stored
 * @returns {Promise<boolean>} False when there is no such organization any more; nothing is stored then
 */
export function changeOrganization(db, where, change, also) {
  const { id } = where;
  return db.$transaction(async (tx) => {
    const { count } = await tx.organizations.updateMany({ where, data: { id } });
    const organization = count > 0 && await tx.organizations.findUnique({ where: { id }, select: { status: true, info: true } });
    if (!organization) return false;
    const { status, info } = organization;
    const isObject = info && typeof info === 'object' && !Array.isArray(info);
    await tx.organizations.update({ where: { id }, data: change({ status, info: isObject ? info : {} }), select: { id: true } });
    if (also) await also(tx);
    return true;
  });
}
