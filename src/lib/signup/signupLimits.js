/**
 * How often a code can be asked for and tried, per email address, per caller and per network.
 *
 * Each time is one row for each of them in usage_logs. A row has no address in it, only a fingerprint
 * made with a key, and it is deleted as soon as the limits no longer need it: at the next code somebody
 * asks for, and by a run every eight hours (vercel.json), so that the last ones go too when nobody
 * comes.
 */
import { createHmac, hkdfSync } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { resolveSessionSecret } from '../auth/sessionToken.js';
import { LIMIT_PROVIDER } from '../usage/limitRows.js';
import { reasonOf } from '../users/newUsers.js';
import { takeTurn } from './turns.js';

/** How far back the limits look, in milliseconds (an hour) */
export const LIMIT_WINDOW = 60 * 60 * 1000;
/** How long a row is kept: what the limits need, and a margin for clocks that differ */
export const LIMIT_ROWS_KEPT = LIMIT_WINDOW + 5 * 60 * 1000;
/** The most rows that one clean-up deletes */
export const LIMIT_ROWS_PER_RUN = 5000;

/** The most in an hour: codes sent, and codes tried */
export const LIMITS = {
  send: { address: 5, caller: 20, network: 60 },
  try: { address: 10, caller: 40, network: 120 },
};

const IGNORES_DOTS = ['gmail.com', 'googlemail.com'];

/**
 * One mailbox, however its address is written: in other letters, with a "+tag", or with dots where the
 * provider ignores them. Only to count with; an email goes to the address as it was typed.
 */
export function mailboxOf(email) {
  const [, name, domain] = email.trim().normalize('NFKC').toLowerCase().match(/^(.*)@(.*?)\.*$/s) ?? [, email, ''];
  const base = name.replace(/(?<=.)\+.*$/s, '');
  return IGNORES_DOTS.includes(domain) ? `${base.replaceAll('.', '')}@gmail.com` : `${base}@${domain}`;
}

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
 * The larger network of an IPv6 caller: one customer can have all 65,536 callers in it. Others share
 * it, so its limit is higher.
 */
const networkOf = (caller) => (caller.endsWith('::/64') ? `${caller.split(':').slice(0, 3).join(':')}::/48` : null);

/** What is counted for one request, always in this order */
function rowsFor(what, { email, req }) {
  const caller = callerOf(req);
  return Object.entries({ address: mailboxOf(email), caller, network: networkOf(caller) })
    .filter(([, value]) => value)
    .map(([by, value]) => ({ action: fingerprint(`${what}:${by}`, value), most: LIMITS[what][by] }));
}

// Who was over a limit a moment ago: refused without a turn and without a question to the database,
// so that they don't keep others waiting. The database has the last word again after a minute.
const over = new Map();
const REMEMBERED = 60 * 1000;
/** The most that are remembered: the oldest one goes first */
export const MOST_REMEMBERED = 1000;

function remember(action, now) {
  over.delete(action);
  over.set(action, now.getTime() + REMEMBERED);
  if (over.size > MOST_REMEMBERED) over.delete(over.keys().next().value);
}

/**
 * Counts one time and says whether it is still within the limits. Both in one step, and one request at
 * a time for each address, caller and network, so many at once can't all pass. On this machine they
 * wait for a turn (turns.js). Others are kept apart by a lock in the database, and nobody waits for
 * that one, because it would take a connection that the rest of the app needs. One that is refused
 * isn't counted.
 *
 * @param {Object} db - Prisma client
 * @param {'send'|'try'} what
 * @param {{ email: string, req: Object }} whose
 * @returns {Promise<'counted'|'limit'|'wait'|'unavailable'>} 'wait': others are being counted. When it
 *   can't be counted, nothing may be sent or tried.
 */
export async function countOnce(db, what, whose, now = new Date()) {
  let endTurn;
  try {
    const rows = rowsFor(what, whose);
    const actions = rows.map(({ action }) => action);
    if (actions.some((action) => over.get(action) > now.getTime())) return 'limit';
    endTurn = await takeTurn(actions);
    if (!endTurn) return 'wait';
    return await db.$transaction(async (tx) => {
      // With a time limit for the questions after it, so that a stuck one doesn't keep its turn
      const [{ free }] = await tx.$queryRaw`SELECT set_config('statement_timeout', '2000', true), bool_and(pg_try_advisory_xact_lock(hashtextextended(action, 0))) AS free FROM unnest(${actions}::text[]) AS action`;
      if (!free) return 'wait';
      const counts = await tx.usage_logs.groupBy({
        by: ['action'],
        where: { provider: LIMIT_PROVIDER, action: { in: actions }, createdAt: { gt: new Date(now.getTime() - LIMIT_WINDOW) } },
        _count: { _all: true },
      });
      const full = rows.filter(({ action, most }) => counts.some((one) => one.action === action && one._count._all >= most));
      for (const { action } of full) remember(action, now);
      if (full.length > 0) return 'limit';
      await tx.usage_logs.createMany({ data: actions.map((action) => ({ provider: LIMIT_PROVIDER, action, createdAt: now })) });
      return 'counted';
    }, { maxWait: 1000, timeout: 5000 });
  } catch (error) {
    console.error('A sign-up limit could not be counted:', reasonOf(error));
    return 'unavailable';
  } finally {
    endTurn?.();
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
