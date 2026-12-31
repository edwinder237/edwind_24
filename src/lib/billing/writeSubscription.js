/**
 * Changes a subscription row together with its history entry, but only while the
 * row is still the one that was read: a payment, a webhook or an administrator
 * may have changed it in between, and the newer state stays.
 *
 * @param {Object} db - Prisma client
 * @param {{ id: number, updatedAt: Date }} row - As read
 * @param {Object} data
 * @param {Object} entry - For subscription_history
 * @returns {Promise<boolean>} False when the row had changed; nothing is written then
 */
export function writeSubscription(db, row, data, entry) {
  return db.$transaction(async (tx) => {
    const { count } = await tx.subscriptions.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data });
    if (count !== 1) return false;
    await tx.subscription_history.create({ data: { subscriptionId: row.id, ...entry } });
    return true;
  });
}
