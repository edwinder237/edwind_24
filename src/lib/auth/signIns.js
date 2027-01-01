/**
 * The rules about sign-ins, in one place: which one still counts, and what ends them. Routes and screens hold none
 * of these, they only ask here.
 *
 * Who asks: the check at each request (withOrgScope.js), the owner console's (platformAdmins.js), and what issues a
 * sign-in (callback.js and the last step of a sign-up).
 *
 * Automatic sign-out: a sign-in ends some time after it was last used, and after a longest time whatever happens. Only
 * what a person does in a page counts as use (utils/signInUse.js says so, and POST /api/auth/in-use notes it), not what a
 * page asks by itself. An organization can choose the strict times: the word "strict" in its info, as `signInTimes`. A
 * sign-in is one for all organizations of a person, so the strictest of them counts, wherever they work at that moment.
 * The cookie stays longer than the sign-in, so that its end is seen, and the session at the sign-in service ended too.
 *
 * "Sign out everywhere": the person's info holds a random mark, and a sign-in carries the one it was made with. A
 * new mark there ends every sign-in from before, on every server at the next request. No clocks are compared. A person
 * without a mark never signed out everywhere, and neither did a sign-in from before there were marks carry one.
 *
 * Other code writes a person's info as a whole. An older copy would bring the mark back that was ended, so every
 * writer holds the person first, or writes only if nothing changed since it read. tests/unit/signIns.test.mjs has the list.
 */

import { randomBytes } from 'node:crypto';
import { SESSION_MAX_AGE_SECONDS } from './sessionToken.js';

const isRecord = (info) => Boolean(info) && typeof info === 'object' && !Array.isArray(info);

/** The mark that a new sign-in of this person gets. Null when they never signed out everywhere */
export const markOf = (person) => (isRecord(person?.info) && person.info.signInMark) || null;

/** The same, for an account that the sign-in service just let in */
export const markAtSignIn = async (db, accountId) => markOf(await db.user.findUnique({ where: { workos_user_id: accountId }, select: { info: true } }));

const MINUTE = 60;
const HOUR = 60 * MINUTE;
/** In seconds. The normal ones are the longest: they count for everybody, also where no organization is known */
export const TIMES = {
  normal: { unused: 8 * HOUR, whole: SESSION_MAX_AGE_SECONDS },
  strict: { unused: 30 * MINUTE, whole: 12 * HOUR }
};

/** The times for somebody who belongs to these organizations: the strictest */
export const timesOf = (organizations) => (organizations.some(({ info }) => info?.signInTimes === 'strict') ? TIMES.strict : TIMES.normal);

/**
 * Why a sign-in no longer counts, or null when it does.
 * @param {Object} session - `req.auth`: verified, so it was issued here
 * @param {{info: Object|null}} person - Their record as it is now
 * @param {Array<{info: Object|null}>} [organizations] - Those that they belong to. Without them the normal times count
 * @returns {'signedOut'|'time'|null}
 */
export function whyEnded(session, person, organizations = []) {
  if ((session.mark ?? null) !== markOf(person)) return 'signedOut';
  const { unused, whole } = timesOf(organizations);
  const now = Date.now() / 1000;
  const isUnused = session.lastUsedAt !== null && now - session.lastUsedAt >= unused;
  return isUnused || now - session.issuedAt >= whole ? 'time' : null;
}

/**
 * Ends every sign-in of a person, at the sign-in service and here. The service comes first: a session that is left
 * there makes a new sign-in without a password. When it can't be reached, those here end all the same.
 *
 * @param {Object} db
 * @param {{id: string, workos_user_id: string}} person
 * @param {(accountId: string) => Promise<boolean>} endAtService - Whether all of theirs ended there
 * @returns {Promise<boolean>} Whether everything ended. If not, it can be done again
 */
export async function endAllSignIns(db, person, endAtService) {
  const isComplete = await endAtService(person.workos_user_id);
  await db.$transaction(async (tx) => {
    await tx.user.updateMany({ where: { id: person.id }, data: { id: person.id } }); // holds them
    const { info } = await tx.user.findUnique({ where: { id: person.id }, select: { info: true } });
    const signInMark = randomBytes(9).toString('base64url');
    await tx.user.update({ where: { id: person.id }, data: { info: { ...(isRecord(info) && info), signInMark } }, select: { id: true } });
  });
  return isComplete;
}
