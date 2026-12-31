/**
 * How often a code can be asked for and tried, per email address and per caller.
 *
 * Each time is one row for the address and one for the caller in usage_logs. A row has no address in
 * it, only a fingerprint made with a key, and it is deleted as soon as the limits no longer need it:
 * at the next code somebody asks for, and by a run every eight hours (vercel.json), so that the last
 * ones go too when nobody comes.
 */
import { createHmac, hkdfSync } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { resolveSessionSecret } from '../auth/sessionToken.js';
import { LIMIT_PROVIDER } from '../usage/limitRows.js';
import { toAddress } from '../users/addresses.js';
import { reasonOf } from '../users/newUsers.js';

/** How far back the limits look, in milliseconds (an hour) */
export const LIMIT_WINDOW = 60 * 60 * 1000;
/** How long a row is kept: what the limits need, and a margin for clocks that differ */
export const LIMIT_ROWS_KEPT = LIMIT_WINDOW + 5 * 60 * 1000;
/** The most rows that one clean-up deletes */
export const LIMIT_ROWS_PER_RUN = 5000;

/** The most in an hour: codes sent, and codes tried */
export const LIMITS = {
  send: { address: 5, caller: 20 },
  try: { address: 10, caller: 40 },
};

/**
 * The network address of whoever sent a request. On the host only from the header that the host
 * writes itself, over anything a visitor puts there. One IPv6 customer has all addresses that start
 * with the same 64 bits, so only those count.
 */
export function callerOf(req) {
  const onHost = process.env.NODE_ENV === 'production';
  const given = String((onHost ? null : req.socket?.remoteAddress) ?? req.headers?.['x-vercel-forwarded-for'] ?? '');
  const address = given.split(',')[0].trim().replace(/%.*$/, '');
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) throw Object.assign(new Error('The host gave no network address'), { code: 'NO_CALLER' });
  // Written in full: eight groups, without the short "::"
  const [start, end] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::').map((part) => part.split(':').filter(Boolean));
  const groups = end ? [...start, ...Array(8 - start.length - end.length).fill('0'), ...end] : start;
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/** What stands in a row: nobody can get back to the address without the key, which is for this only */
function fingerprint(kind, value) {
  const { secret } = resolveSessionSecret() ?? {};
  if (!secret) throw Object.assign(new Error('No key for the limits'), { code: 'NO_KEY' });
  const key = Buffer.from(hkdfSync('sha256', secret, 'edbahn-signup-limits', 'fingerprint-v1', 32));
  return `${kind}:${createHmac('sha256', key).update(`${kind}:${value}`).digest('base64url')}`;
}

/**
 * Counts one time and says whether it is still within the limits. Both in one step: requests for the
 * same address or from the same caller wait for each other, so many at once can't all pass. One that
 * is refused isn't counted.
 *
 * @param {Object} db - Prisma client
 * @param {'send'|'try'} what
 * @param {{ email: string, req: Object }} whose
 * @returns {Promise<'counted'|'limit'|'unavailable'>} When it can't be counted, nothing may be sent or tried
 */
export async function countOnce(db, what, { email, req }, now = new Date()) {
  try {
    const rows = [
      { action: fingerprint(`${what}:address`, toAddress(email)), most: LIMITS[what].address },
      { action: fingerprint(`${what}:caller`, callerOf(req)), most: LIMITS[what].caller },
    ]; // always the address first, so that two requests never wait for each other
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
      for (const { action } of rows) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${action}, 0))`;
      for (const { action, most } of rows) {
        const count = await tx.usage_logs.count({ where: { provider: LIMIT_PROVIDER, action, createdAt: { gt: new Date(now.getTime() - LIMIT_WINDOW) } } });
        if (count >= most) return 'limit';
      }
      await tx.usage_logs.createMany({ data: rows.map(({ action }) => ({ provider: LIMIT_PROVIDER, action, createdAt: now })) });
      return 'counted';
    }, { maxWait: 2000, timeout: 5000 });
  } catch (error) {
    console.error('A sign-up limit could not be counted:', reasonOf(error));
    return 'unavailable';
  }
}

/**
 * Deletes the rows that the limits no longer need, and no others. When it fails, that is only
 * written down: the next one deletes them.
 */
export async function cleanUpLimits(db, now = new Date()) {
  try {
    const { count } = await db.usage_logs.deleteMany({
      where: { provider: LIMIT_PROVIDER, createdAt: { lt: new Date(now.getTime() - LIMIT_ROWS_KEPT) } },
      limit: LIMIT_ROWS_PER_RUN,
    });
    if (count > 0) console.log(`Sign-up limits: ${count} old rows deleted`);
  } catch (error) {
    console.error('Old rows of the sign-up limits could not be deleted:', reasonOf(error));
  }
}
