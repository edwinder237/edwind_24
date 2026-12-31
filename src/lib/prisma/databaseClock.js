/**
 * The database's clock. Several servers write the times that are compared with each other, and their own clocks can
 * differ. So a time that another server compares is told by the one clock they share.
 *
 * The difference is asked for when such a time is needed, and at most once a minute, unless the answers are slow. No normal request needs one.
 */

const KEPT_MS = 60 * 1000;
let known = null;

/** Two servers can still differ by the time that asking takes, and this is well above it */
export const CLOCKS_DIFFER_MS = 2000;

/** The moment of the answer lies somewhere within the question, so a slow one can be off by half of its time */
const SLOW_MS = 500;
const TRIES = 3;

async function measuredOnce(db) {
  const before = Date.now();
  const [{ now }] = await db.$queryRaw`SELECT clock_timestamp() AS "now"`;
  const after = Date.now();
  return { difference: now.getTime() - (before + after) / 2, took: after - before };
}

/** The first question on a new connection counts the time of connecting too. So a slow one is asked again */
async function measured(db) {
  let best = await measuredOnce(db);
  for (let tries = 1; best.took > SLOW_MS && tries < TRIES; tries += 1) {
    const next = await measuredOnce(db);
    if (next.took < best.took) best = next;
  }
  return best;
}

/**
 * @param {Object} db
 * @param {number} [moment] - By this server's own clock, a moment ago at most
 * @returns {Promise<Date>} The same moment by the database's clock
 */
export async function onDatabaseClock(db, moment = Date.now()) {
  if (!known || Math.abs(Date.now() - known.at) > KEPT_MS) {
    const asked = { at: Date.now(), answer: measured(db) };
    known = asked;
    const forget = () => { if (known === asked) known = null; };
    asked.answer.then(({ took }) => { if (took > SLOW_MS) forget(); }, forget); // all were slow: the next one asks again
  }
  return new Date(moment + (await known.answer).difference);
}
