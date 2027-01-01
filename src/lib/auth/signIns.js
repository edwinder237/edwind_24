/**
 * The rules about sign-ins, in one place: which one still counts, and what ends them. Routes and screens hold none
 * of these, they only ask here.
 *
 * Who asks: the check at each request (withOrgScope.js), the owner console's (platformAdmins.js), and what issues a
 * sign-in (callback.js and the last step of a sign-up).
 *
 * "Sign out everywhere": the person's info holds a random mark, and a sign-in carries the one it was made with. A
 * new mark there ends every sign-in from before, on every server at the next request. No clocks are compared. A person
 * without a mark never signed out everywhere, and neither did a sign-in from before there were marks carry one.
 *
 * Other code writes a person's info as a whole. An older copy would bring the mark back that was ended, so every
 * writer holds the person first, or writes only if nothing changed since it read. tests/unit/signIns.test.mjs has the list.
 */

import { randomBytes } from 'node:crypto';

const isRecord = (info) => Boolean(info) && typeof info === 'object' && !Array.isArray(info);

/** The mark that a new sign-in of this person gets. Null when they never signed out everywhere */
export const markOf = (person) => (isRecord(person?.info) && person.info.signInMark) || null;

/** The same, for an account that the sign-in service just let in */
export const markAtSignIn = async (db, accountId) => markOf(await db.user.findUnique({ where: { workos_user_id: accountId }, select: { info: true } }));

/**
 * Whether a sign-in still counts.
 * @param {{mark: string|null}|null} session - `req.auth`: verified, so it was issued here and is within its time
 * @param {{info: Object|null}} person - Their record as it is now
 */
export const stillCounts = (session, person) => (session?.mark ?? null) === markOf(person);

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
