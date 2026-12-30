/**
 * Writes the per-email log and waits for it, so the rows are not lost when
 * the request ends. Never throws: a failed log must not stop or fail a send.
 *
 * The database is passed in, so the unit tests run without one.
 */

/**
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {Array<Object>} params.records - Email log rows (same shape as logEmail takes)
 * @returns {Promise<number>} How many rows were written
 */
export async function saveEmailLogs({ db, records }) {
  const valid = (Array.isArray(records) ? records : []).filter(record => record && record.sub_organizationId && record.recipientEmail);
  if (valid.length === 0) return 0;

  try {
    const result = await db.email_logs.createMany({ data: valid });
    return result?.count ?? valid.length;
  } catch (error) {
    console.error('[EmailLogger] Could not write the email log:', error?.code || error?.name || 'error');
    return 0;
  }
}
