/**
 * Which record a sign-in leads to, and who may come in for the first time.
 */

import { findByAddress } from './addresses.js';
import { reasonOf } from './newUsers.js';

/** Whether the sign-in service says that this account no longer exists. No answer, or any other one, doesn't. */
async function isGone(workos, accountId) {
  try {
    await workos.userManagement.getUser(accountId);
    return false;
  } catch (error) {
    return error?.status === 404;
  }
}

/**
 * The record of the person who signs in: the one linked to their account, or else the one with their
 * address.
 * - Linked to no account yet, as with an invitation: theirs when the address is exactly the same. In
 *   other capitals only when the service verified it.
 * - Linked to another account: theirs only when the address is verified and that account is gone.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {Object} workos - The sign-in service, with a time limit
 * @param {Object} user - As the sign-in service describes the person
 * @returns {Promise<{record: Object|null, isOfAnother?: boolean}>} Neither: a new person
 */
export async function recordAtSignIn(db, workos, user) {
  const own = await db.user.findUnique({ where: { workos_user_id: user.id } });
  if (own) return { record: own };
  const record = await findByAddress(db, user.email);
  const isVerified = user.emailVerified === true;
  if (record?.workos_user_id) {
    return isVerified && await isGone(workos, record.workos_user_id) ? { record } : { record: null, isOfAnother: true };
  }
  return { record: isVerified || record?.email === user.email ? record : null };
}

/**
 * Whether this person was invited and has not signed in yet. They are stored as inactive, like
 * somebody who was switched off; `info.switchedOffAt` tells the two apart.
 */
export const isInvited = (record) => record.isActive === false && !record.workos_user_id && !record.info?.switchedOffAt;

/** What to store when somebody is switched off. Before their first sign-in that is noted, see isInvited. */
export const switchedOff = (record) => ({
  isActive: false,
  ...(!record.workos_user_id && { info: { ...(record.info || {}), switchedOffAt: new Date().toISOString() } }),
});

/** What to store when somebody is switched on */
export function switchedOn(record) {
  const { switchedOffAt, ...info } = record.info || {};
  return { isActive: true, ...(switchedOffAt && { info }) };
}

/**
 * Takes back the open invitation of somebody who is switched off before their first sign-in. When the
 * service fails they still can't come in: see isInvited.
 *
 * @param {Object} workos - The sign-in service, with a time limit
 * @param {{email: string, workos_user_id: string|null}} record
 * @param {string|null} workosOrgId - Only invitations of this organization
 */
export async function revokeInvitationOf(workos, record, workosOrgId) {
  if (record.workos_user_id || !workosOrgId) return;
  try {
    const { data } = await workos.userManagement.listInvitations({ email: record.email, organizationId: workosOrgId });
    for (const { id } of data.filter(({ state }) => state === 'pending')) await workos.userManagement.revokeInvitation(id);
  } catch (error) {
    console.error('The invitation of a person who was switched off is still open:', reasonOf(error));
  }
}
