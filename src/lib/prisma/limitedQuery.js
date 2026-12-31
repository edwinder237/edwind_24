/** A count for the owner console is stopped after this many milliseconds */
const TIME_LIMIT = 3000;

/**
 * Runs one query with a time limit. The limit holds for this query only.
 * @param {Object} db - The Prisma client
 * @param {Object} query - From Prisma.sql
 * @returns {Promise<Array>} The rows
 */
export async function queryWithTimeLimit(db, query) {
  const [, rows] = await db.$transaction([
    db.$executeRaw`SELECT set_config('statement_timeout', ${String(TIME_LIMIT)}, true)`,
    db.$queryRaw(query)
  ]);
  return rows;
}
