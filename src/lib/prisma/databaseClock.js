/**
 * The database's clock. Several servers write the times that are compared with each other, and their own clocks can
 * differ. So a time that another server compares is told by the one clock they share.
 *
 * The difference is asked for when such a time is needed, and at most once a minute. No normal request needs one.
 */

const KEPT_MS = 60 * 1000;
let known = null;

/** Two servers can still differ by the time that asking takes, and this is well above it */
export const CLOCKS_DIFFER_MS = 2000;

async function measured(db) {
  const before = Date.now();
  const [{ now }] = await db.$queryRaw`SELECT clock_timestamp() AS "now"`;
  return now.getTime() - (before + Date.now()) / 2;
}

/**
 * @param {Object} db
 * @param {number} [moment] - By this server's own clock, a moment ago at most
 * @returns {Promise<Date>} The same moment by the database's clock
 */
export async function onDatabaseClock(db, moment = Date.now()) {
  if (!known || Math.abs(Date.now() - known.at) > KEPT_MS) {
    const asked = { at: Date.now(), difference: measured(db) };
    known = asked;
    asked.difference.catch(() => { if (known === asked) known = null; });
  }
  return new Date(moment + await known.difference);
}
