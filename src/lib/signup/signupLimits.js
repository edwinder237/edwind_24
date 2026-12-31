/**
 * How often a code can be asked for and tried, per email address, per caller and per network, and how
 * many emails with one go out to everybody together. The codes of a sign-up and those of a first
 * sign-in (arrival.js) are counted apart, so that sign-ups can't use up what invited people need.
 *
 * Each time is one row for each of them in usage_logs. A row has no address in it, only a fingerprint
 * made with a key, and it is deleted as soon as the limits no longer need it: at the next code somebody
 * asks for, and by a run every eight hours (vercel.json), so that the last ones go too when nobody
 * comes. An email is also recorded like every other one the app sends, without who it was for; the
 * limits for everybody together count those.
 */
import { isIPv4, isIPv6 } from 'node:net';
import { COST_PER_EMAIL_USD, finishEmailUsage } from '../usage/emailUsage.js';
import { LIMIT_PROVIDER } from '../usage/limitRows.js';
import { reasonOf } from '../users/newUsers.js';
import { keyedFingerprint } from './keyedFingerprint.js';
import { takeTurn } from './turns.js';

const HOUR = 60 * 60 * 1000;
const CLOCKS = 5 * 60 * 1000; // clocks that differ
/** How far back the limits of an address, a caller and a network look, in milliseconds */
export const LIMIT_WINDOW = HOUR;
/**
 * The same for the codes tried for one address, so that small portions don't add up to many in a day.
 * Not a whole day: with the time until the next clean-up, its rows would then be kept for longer.
 */
export const TRIES_WINDOW = 7.5 * HOUR;
/** How long a row is kept: what the limits need, and a margin */
export const LIMIT_ROWS_KEPT = LIMIT_WINDOW + CLOCKS;
export const TRIES_ROWS_KEPT = TRIES_WINDOW + CLOCKS;
const TRIES = 'try:address'; // both limits below
/** The most rows that one clean-up deletes */
export const LIMIT_ROWS_PER_RUN = 5000;

/**
 * The most in an hour: codes sent, and codes tried. For the tries of an address in TRIES_WINDOW: from
 * one network about 20 a day, and three times as many from all of them, so that nobody can use up the
 * tries of somebody else from one place. Thousands of people with one mobile provider can share a
 * larger network, so one of them who uses up a caller's limit leaves as much for the others.
 */
export const LIMITS = {
  send: { address: 5, caller: 8, network: 16 },
  try: { address: 21, 'address-network': 7, caller: 40, network: 400 },
};
/**
 * What the codes are for: how their emails are recorded in usage_logs, and the most of those for
 * everybody together. The app's other emails need the rest of what is allowed. `isQuiet`: nobody is
 * told whether an email goes out, so also not that there is no room for one (reserveEmail).
 */
export const SIGN_UP = { name: 'sign-up', email: { provider: 'resend', action: 'signup_code' }, most: { hour: 20, day: 50 } };
export const SIGN_IN = { name: 'sign-in', email: { provider: 'resend', action: 'signin_code' }, most: { hour: 20, day: 30 }, isQuiet: true };
/**
 * What visitors write in the contact form goes to the team by email, and is counted with the same rows:
 * how many in a day from everybody together, and nothing about who wrote.
 */
export const CONTACT_FORM = { name: 'contact form', email: { provider: 'resend', action: 'contact_form' }, most: { hour: 10, day: 10 } };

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

/**
 * The larger network of an IPv6 caller: one customer can have all 65,536 callers in it. Others share
 * it, so its limit is higher.
 */
const networkOf = (caller) => (caller.endsWith('::/64') ? `${caller.split(':').slice(0, 3).join(':')}::/48` : null);

/** How something is counted. Nobody can get back from the fingerprint to the address without the key */
const actionFor = (use, what, by, value) => `${what}:${by}:${keyedFingerprint('limits', `${use.name}:${what}:${by}:${value}`)}`;
const windowOf = (action) => (action.startsWith(TRIES) ? TRIES_WINDOW : LIMIT_WINDOW);

/** What is counted for one request */
function rowsFor(use, what, { email, req }) {
  const caller = callerOf(req);
  const [address, network] = [mailboxOf(email), networkOf(caller)];
  return Object.entries({ address, 'address-network': `${address}|${network ?? caller}`, caller, network })
    .filter(([by, value]) => value && LIMITS[what][by])
    .map(([by, value]) => ({ action: actionFor(use, what, by, value), most: LIMITS[what][by] }));
}

/** The answer when these are full: after how many hours at the latest there is room again */
const refusedFor = (actions) => ({ refused: 'limit', hours: Math.ceil(Math.max(...actions.map(windowOf)) / HOUR) });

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

const recordOf = ({ email }, now) => ({ data: { ...email, inputSize: 1, estimatedCostUsd: COST_PER_EMAIL_USD, createdAt: now }, select: { id: true } });

/** Whether as many of these emails were sent as may be, in the last hour or the last day, without `own` new ones */
async function isAllSent(db, { name, email, most }, now, own = 0) {
  const since = (span) => new Date(now.getTime() - span);
  const emails = await db.usage_logs.findMany({
    where: { ...email, success: true, createdAt: { gt: since(24 * HOUR) } },
    select: { createdAt: true }, take: most.day + own,
  });
  const inHour = emails.filter(({ createdAt }) => createdAt > since(HOUR)).length - own;
  const inDay = emails.length - own;
  if (inHour < most.hour && inDay < most.day) return false;
  console.warn(`The ${name} sent ${inHour} emails in an hour and ${inDay} in a day: no more for now`);
  return true;
}

/**
 * Room for one email of a use of which nobody is told that there is none: only a line in the log says
 * so. Only for an email that really goes out, so that a stranger can't use up the room with addresses
 * that nobody waits for. Its record is written first and looked at after, as in emailUsage.js: many at
 * once can't all pass, and nobody waits for a turn. Throws when it can't be recorded: then it may not go.
 * @returns {Promise<number|null>} The record of the email that may be sent now
 */
export async function reserveEmail(db, use, now = new Date()) {
  const { id } = await db.usage_logs.create(recordOf(use, now));
  if (!await isAllSent(db, use, now, 1)) return id;
  await finishEmailUsage({ db, id, emailsSent: 0, errorCode: 'NO_ROOM' });
  return null;
}

/**
 * The same for a use where whoever asks is told that there is no room. It is looked at before the record
 * is written too, and remembered for a minute: many requests then don't leave as many records and lines.
 * @returns {Promise<number|null>} The record of the email that may be sent now
 */
export async function reserveOpenEmail(db, use, now = new Date()) {
  const everybody = `send:everybody:${use.name}`;
  if (over.get(everybody) > now.getTime()) return null;
  const id = await isAllSent(db, use, now) ? null : await reserveEmail(db, use, now);
  if (id === null) remember(everybody, now);
  return id;
}

/**
 * Counts one time and says whether it is still within the limits. Both in one step, one request at a
 * time for each address, caller and network, and one email at a time for everybody, so many at once
 * can't all pass. On this machine they wait for a turn (turns.js). Others are kept apart by a lock in
 * the database, and nobody waits for that one, because it would take a connection that the rest of the
 * app needs. One that is refused isn't counted.
 *
 * @param {Object} db - Prisma client
 * @param {'send'|'try'} what
 * @param {{ email: string, req: Object, use?: Object, emailId?: number }} whose - `use`: SIGN_UP, or
 *   SIGN_IN. `emailId`: the number that the code that is tried was given
 * @returns {Promise<{ emailId?: number, isOld?: boolean }|{ refused: 'limit'|'full'|'wait'|'unavailable', hours?: number }>}
 *   `emailId`: the number of a new code. It is the record of the email that may be sent now; for a quiet
 *   use it is only what was counted for the address. `isOld`: a newer code was asked for since. 'full':
 *   the limit for everybody together, never for a quiet use; 'wait': others are being counted. When it
 *   can't be counted, nothing may be sent or tried.
 */
export async function countOnce(db, what, whose, now = new Date()) {
  const { use = SIGN_UP } = whose;
  const everybody = `send:everybody:${use.name}`;
  let endTurn;
  try {
    const rows = rowsFor(use, what, whose);
    const actions = rows.map(({ action }) => action);
    const codes = actionFor(use, 'send', 'address', mailboxOf(whose.email)); // one row for each code for this mailbox
    const together = what === 'send' && !use.isQuiet ? [everybody] : [];
    const isOver = (action) => over.get(action) > now.getTime();
    if (actions.some(isOver)) return refusedFor(actions.filter(isOver));
    if (together.some(isOver)) return { refused: 'full' };
    endTurn = await takeTurn(actions, together);
    if (!endTurn) return { refused: 'wait' };
    return await db.$transaction(async (tx) => {
      // With a time limit for the questions after it, so that a stuck one doesn't keep its turn, and one for the time
      // between them: when the host freezes this code halfway, the database ends the step itself
      const [{ free }] = await tx.$queryRaw`SELECT set_config('statement_timeout', '2000', true), set_config('idle_in_transaction_session_timeout', '5000', true), bool_and(pg_try_advisory_xact_lock(hashtextextended(action, 0))) AS free FROM unnest(${[...actions, ...together]}::text[]) AS action`;
      if (!free) return { refused: 'wait' };
      const counts = await tx.usage_logs.groupBy({
        by: ['action'],
        where: { provider: LIMIT_PROVIDER, OR: actions.map((action) => ({ action, createdAt: { gt: new Date(now.getTime() - windowOf(action)) } })) },
        _count: { _all: true },
      });
      const full = rows.filter(({ action, most }) => counts.some((one) => one.action === action && one._count._all >= most)).map(({ action }) => action);
      for (const action of full) remember(action, now);
      if (full.length > 0) return refusedFor(full);
      if (together.length > 0 && await isAllSent(tx, use, now)) {
        remember(everybody, now);
        return { refused: 'full' };
      }
      const counted = await tx.usage_logs.createManyAndReturn({ data: actions.map((action) => ({ provider: LIMIT_PROVIDER, action, createdAt: now })), select: { id: true, action: true } });
      if (what === 'try') {
        // Asked for after that one. The rows for a mailbox are written one after the other
        const newer = { provider: LIMIT_PROVIDER, action: codes, id: { gt: whose.emailId ?? 0 } };
        return { isOld: await tx.usage_logs.count({ where: newer }) > 0 };
      }
      if (use.isQuiet) return { emailId: counted.find(({ action }) => action === codes).id };
      const { id } = await tx.usage_logs.create(recordOf(use, now));
      return { emailId: id };
    }, { maxWait: 1000, timeout: 5000 });
  } catch (error) {
    console.error('A sign-up limit could not be counted:', reasonOf(error));
    return { refused: 'unavailable' };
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
      where: {
        provider: LIMIT_PROVIDER,
        createdAt: { lt: new Date(now.getTime() - LIMIT_ROWS_KEPT) },
        OR: [{ NOT: { action: { startsWith: TRIES } } }, { createdAt: { lt: new Date(now.getTime() - TRIES_ROWS_KEPT) } }],
      },
      limit: LIMIT_ROWS_PER_RUN,
    });
    if (count > 0) console.log(`Sign-up limits: ${count} old rows deleted`);
  } catch (error) {
    console.error('Old rows of the sign-up limits could not be deleted:', reasonOf(error));
  }
}
