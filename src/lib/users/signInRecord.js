/**
 * Which record a sign-in leads to, who may come in for the first time, and in which organization.
 */

import { isPlatformAdmin } from '../auth/platformAdmins.js';
import { isActiveMembership } from '../auth/workosMemberships.js';
import { isOff } from '../organization/organizationState.js';
import { findByAddress, isSameAddress } from './addresses.js';
import { reasonOf, revokeOpenInvitations, wasDeleted } from './newUsers.js';

/** Whether the sign-in service says that this account no longer exists. No answer, or any other one, doesn't. */
async function isGone(workos, accountId) {
  try {
    await workos.userManagement.getUser(accountId);
    return false;
  } catch (error) {
    return error?.status === 404;
  }
}

const ORGANIZATION = { id: true, workos_org_id: true, title: true, status: true, deletedAt: true };

/** Those of these invitations or memberships of the sign-in service that are of an organization here that is on */
async function ofOnesThatAreOn(db, list) {
  const ids = list.map((one) => one.organizationId).filter(Boolean);
  const organizations = ids.length > 0 ? await db.organizations.findMany({ where: { workos_org_id: { in: ids } }, select: ORGANIZATION }) : [];
  return list.filter((one) => organizations.some((organization) => organization.workos_org_id === one.organizationId && !isOff(organization)));
}

/** The invitations that the sign-in service has for an address, of every organization and in every state */
async function invitationsFor(workos, email) {
  const { data } = await workos.userManagement.listInvitations({ email, limit: 100 });
  return data.filter((one) => isSameAddress(one.email, email));
}

/**
 * Whether this very account accepted an invitation to its address, of an organization here that is on.
 * The link is only in that email, but the service calls the address verified only when it was used
 * within some minutes. Throws when the service doesn't answer: then nobody comes in.
 */
async function hasAcceptedInvitation(db, workos, { id, email }) {
  const theirs = (await invitationsFor(workos, email)).filter((one) => one.state === 'accepted' && one.acceptedUserId === id);
  return (await ofOnesThatAreOn(db, theirs)).length > 0;
}

const A_MOMENT = 15 * 60 * 1000;
/**
 * Whoever makes their account from an invitation isn't asked for a code (needsCode). A line in the log when
 * somebody is asked although they accepted one a moment ago, to see whether the two are told apart well.
 */
export async function noteJustAccepted(workos, { id, email, createdAt }) {
  const theirs = await invitationsFor(workos, email).catch(() => []);
  if (!theirs.some((one) => one.acceptedUserId === id && Date.now() - Date.parse(one.acceptedAt) < A_MOMENT)) return;
  console.info(`[sign-in] A code is asked for right after an invitation was accepted. The account is ${Math.round((Date.now() - Date.parse(createdAt)) / 1000)} seconds old.`);
}

/**
 * Accepts the open invitations to an address, of organizations here that are on, as the link in the email
 * does. For somebody who comes in for the first time without that link: their address is proven, but the
 * service lets nobody into an organization before the invitation is accepted. Throws when it can't be
 * done: then they don't come in yet, and the next sign-in tries again.
 * @returns {Promise<boolean>} Whether there was one
 */
export async function acceptInvitations(db, workos, email) {
  const open = await ofOnesThatAreOn(db, (await invitationsFor(workos, email)).filter((one) => one.state === 'pending'));
  for (const { id } of open) await workos.userManagement.acceptInvitation(id);
  return open.length > 0;
}

/**
 * The record of the person who signs in: the one linked to their account, or else the one with their
 * address. That one, or a new one, is only for somebody whose address is proven. This is settled before
 * the address is looked up, so that the answer doesn't tell whether it has a record.
 * - Linked to no account yet, as with an invitation: theirs.
 * - Linked to another account: theirs only when the address is verified and that account is gone.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {Object} workos - The sign-in service, with a time limit
 * @param {Object} user - As the sign-in service describes the person
 * @returns {Promise<{record: Object|null, isUnproven?: boolean, isOfAnother?: boolean}>} None: a new person
 */
export async function recordAtSignIn(db, workos, user) {
  const isVerified = user.emailVerified === true;
  const own = await db.user.findUnique({ where: { workos_user_id: user.id } });
  if (own) {
    if (!isVerified) console.warn('[sign-in] Somebody with a record arrived with an address that is not verified.');
    return { record: own };
  }
  if (!isVerified) {
    if (!await hasAcceptedInvitation(db, workos, user)) return { record: null, isUnproven: true };
    console.warn('[sign-in] Somebody arrived by their invitation, with an address that is not verified.');
  }
  const record = await findByAddress(db, user.email);
  if (!record?.workos_user_id || record.workos_user_id === user.id) return { record }; // the same: another tab of theirs was first
  return isVerified && await isGone(workos, record.workos_user_id) ? { record } : { record: null, isOfAnother: true };
}

/** Whether this account has a record that is switched on */
export async function isLinked(db, accountId) {
  const record = await db.user.findUnique({ where: { workos_user_id: accountId }, select: { isActive: true } }).catch(() => null);
  return record?.isActive === true;
}

/**
 * Whether this person was invited and has not signed in yet. They are stored as inactive, like
 * somebody who was switched off; `info.switchedOffAt` tells the two apart, and so does `info.switchedOffBy`.
 */
export const isInvited = (record) => record.isActive === false && !record.workos_user_id && !record.info?.switchedOffAt && !record.info?.switchedOffBy;

/**
 * Whether the organization of somebody who never signed in is switched off or deleted. The people who
 * did are switched off with it; these have no membership yet. They can come in once it is on again.
 */
export async function isOrganizationOff(db, record) {
  if (record.workos_user_id || !record.sub_organizationId) return false;
  const found = await db.sub_organizations.findUnique({ where: { id: record.sub_organizationId }, select: { organization: { select: { status: true, deletedAt: true } } } });
  return isOff(found?.organization);
}

/**
 * Whether nobody may sign in with this record: they were switched off, or their organization was before
 * they came in for the first time. Without a record: whether they had one that was deleted.
 */
export const isShutOut = async (db, record, user) => (record
  ? (record.isActive === false && !isInvited(record)) || isOrganizationOff(db, record)
  : wasDeleted(db, user));

/**
 * Whether an organization here that is on waits for this person: once their address is proven they come
 * in, by their record, an invitation or a membership. Somebody the service calls verified comes in by any
 * record, as they do without a code. For somebody whose address isn't proven yet; the answer is not for
 * them (arrival.js). Throws when the service or the database doesn't answer.
 */
export async function isExpected(db, workos, user) {
  const { record, isOfAnother } = await recordAtSignIn(db, workos, { ...user, emailVerified: true });
  if (isOfAnother || await isShutOut(db, record, user)) return false;
  if (record && (record.sub_organizationId || user.emailVerified === true)) return true;
  const [invitations, { data: memberships }] = await Promise.all([
    invitationsFor(workos, user.email),
    workos.userManagement.listOrganizationMemberships({ userId: user.id, limit: 100 }),
  ]);
  const theirs = [...invitations.filter(({ state }) => ['pending', 'accepted'].includes(state)), ...memberships.filter(isActiveMembership)];
  return (await ofOnesThatAreOn(db, theirs)).length > 0;
}

/**
 * The organization somebody works in after signing in: the one they picked at the sign-in service, else
 * the one on their record, else their first membership. One that is switched off is only for a platform
 * admin, and one in which their membership ended is for nobody.
 *
 * @param {Object} db - Prisma client (or a stand-in with the same calls)
 * @param {string} accountId
 * @param {Array} memberships - As the sign-in service lists them. Empty when it didn't answer: then our records decide
 * @param {string} [pickedId] - The organization's id at the sign-in service
 * @param {string|null} [stayInId] - The id of one to stay in, before all others. It counts only if it is one of theirs
 * @returns {Promise<{organization: Object|null, isOut: boolean}>} `isOut`: they belong, or belonged, somewhere, and can work nowhere
 */
export async function organizationAtSignIn(db, accountId, memberships, pickedId, stayInId = null) {
  const listed = memberships.filter(({ status }) => status !== 'pending'); // one that isn't accepted yet is none
  const record = await db.user.findUnique({
    where: { workos_user_id: accountId },
    select: {
      sub_organization: { select: { organization: { select: ORGANIZATION } } },
      organization_memberships: { select: { status: true, organization: { select: ORGANIZATION } } },
    },
  });
  const recorded = record?.organization_memberships ?? [];
  const hasEnded = ({ id, workos_org_id: workosId }) => recorded.some((one) => one.organization.id === id && !isActiveMembership(one))
    || listed.some((one) => one.organizationId === workosId && !isActiveMembership(one));
  const ids = [pickedId, ...listed.map((one) => one.organizationId)];
  // Deleted ones too: the shared client leaves them out unless a question names `deletedAt`
  const found = await db.organizations.findMany({ where: { workos_org_id: { in: ids.filter(Boolean) }, deletedAt: {} }, select: ORGANIZATION });
  const [picked, ...others] = ids.map((id) => found.find((one) => one.workos_org_id === id));
  const known = [picked, record?.sub_organization?.organization, ...others, ...recorded.map((one) => one.organization)].filter(Boolean);
  const isAdmin = isPlatformAdmin(accountId);
  const organization = [...known.filter(({ id }) => id === stayInId), ...known].find((one) => !hasEnded(one) && (!isOff(one) || (isAdmin && !one.deletedAt))) ?? null;
  return { organization, isOut: known.length > 0 && !organization && !isAdmin };
}

const PLATFORM = 'platform';
export const OFF_BY_PLATFORM = 'This account was switched off by EDWIND. Please contact support.';

/**
 * What to store when somebody is switched off. Before their first sign-in that is noted, see isInvited,
 * and always in the owner console: then no organization switches them on again, see isOffByPlatform.
 */
export const switchedOff = (record, { byPlatform = false } = {}) => ({
  isActive: false,
  ...((byPlatform || !record.workos_user_id) && {
    info: { ...(record.info || {}), switchedOffAt: new Date().toISOString(), ...(byPlatform && { switchedOffBy: PLATFORM }) },
  }),
});

/** Whether the owner console switched this account off. Only there it is switched on again */
export const isOffByPlatform = (record) => record.isActive === false && record.info?.switchedOffBy === PLATFORM;

/** What to store when somebody is switched on */
export function switchedOn(record) {
  const { switchedOffAt, switchedOffBy, ...info } = record.info || {};
  return { isActive: true, ...((switchedOffAt || switchedOffBy) && { info }) };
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
    await revokeOpenInvitations(workos, { email: record.email, workosOrgId });
  } catch (error) {
    console.error('The invitation of a person who was switched off is still open:', reasonOf(error));
  }
}
