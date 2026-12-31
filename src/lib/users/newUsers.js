/**
 * New people: a username that is free, and nothing half-made when a step fails.
 * The database client and the sign-in service are passed in, for tests.
 */
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkOS } from '@workos-inc/node';
import { toAssignableRole } from '../auth/assignableRoles.js';
import { findByAddress, inAnyCapitals, isSameAddress, toAddress } from './addresses.js';

/** What a log says of a failure: a status or a code, never the message, which can name a person */
export const reasonOf = (error) => [error?.status, error?.rawData?.code ?? error?.code ?? error?.cause?.name].filter(Boolean).join(' ') || error?.name || 'unknown';

const TRIES = 5;
/**
 * How long the steps of one invitation may take, in milliseconds. Without any answer it ends after 10
 * seconds: the send, two look-ups with a pause between, and the revoking. With the longest wait for
 * another attempt before it, that fits in the transaction, and all of it in the 15 seconds a request
 * can count on.
 */
export const LIMITS = Object.freeze({ send: 4500, other: 1500, pause: 1000, wait: 2000, transaction: 13000 });

/** The sign-in service for invitations. Its package has no time limit of its own. */
export function invitationService(limits = LIMITS) {
  const isSend = (url, method) => method === 'POST' && new URL(url).pathname.endsWith('/invitations');
  return new WorkOS(process.env.WORKOS_API_KEY, {
    fetchFn: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(isSend(url, options?.method) ? limits.send : limits.other) }),
  });
}

/** Whether the database refused a record because another one has the same value in this field */
export function isTaken(error, field) {
  return error?.code === 'P2002' && [error.meta?.target ?? []].flat().some((name) => String(name).includes(field));
}

/**
 * Runs `create` with a username that is free: the part of the email before the "@", with a short
 * addition when somebody has it. The database decides, so two at the same moment both get one.
 */
async function withFreeUsername(email, create) {
  const name = email.split('@')[0];
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await create(attempt === 1 ? name : `${name}-${randomBytes(3).toString('hex')}`);
    } catch (error) {
      if (attempt === TRIES || !isTaken(error, 'username')) throw error;
    }
  }
}

/** Creates a person, with a username that is free and the address in small letters */
export function createUser(db, data) {
  const email = toAddress(data.email);
  return withFreeUsername(email, (username) => db.user.create({ data: { ...data, email, username } }));
}

/**
 * The record of a person who signs in for the first time.
 * @param {Object} user - As the sign-in service describes the person
 * @returns {Promise<boolean>} Whether there is a record now
 */
export async function createUserAtSignIn(db, user) {
  try {
    await createUser(db, {
      id: user.id,
      workos_user_id: user.id,
      email: user.email,
      name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'WorkOS User',
      firstName: user.firstName || 'WorkOS',
      lastName: user.lastName || 'User',
      password: 'workos_managed',
      isActive: true,
      info: { bio: '', phone: '', workos_user: true, onboardingComplete: false },
      sub_organizationId: null, // Set during onboarding
    });
    return true;
  } catch (error) {
    // The same person can arrive twice at the same moment: the other request made the record
    const made = await db.user.findUnique({ where: { workos_user_id: user.id }, select: { id: true } }).catch(() => null);
    if (!made) console.error('No record could be made at sign-in:', reasonOf(error));
    return Boolean(made);
  }
}

/** Whether this person had a record that was deleted. The other look-ups leave deleted records out. */
export async function wasDeleted(db, { id, email }) {
  const records = await db.user.findMany({
    where: { deletedAt: { not: null }, OR: [...(id ? [{ workos_user_id: id }] : []), { email: inAnyCapitals(email) }] },
    select: { workos_user_id: true, email: true },
  });
  return records.some((record) => (id && record.workos_user_id === id) || isSameAddress(record.email, email));
}

/**
 * Whether there is, or was, a record for this account or its address, also when several differ only in
 * capitals. A sign-up is for people without one.
 * @param {{ id?: string, email: string }} user - As the sign-in service describes the person, or only
 *   an address when it has no account for it
 * @param {Object} [options]
 * @param {string|null} [options.besides] - The record this sign-up made itself, at an earlier try
 */
export async function hasRecord(db, { id, email }, { besides = null } = {}) {
  const who = { OR: [...(id ? [{ id }, { workos_user_id: id }] : []), { email: inAnyCapitals(email) }] };
  const isTheirs = (record) => (id && [record.id, record.workos_user_id].includes(id)) || isSameAddress(record.email, email);
  // Both at the same time: the answer takes as long for somebody with a record as for everybody else
  const [records, isDeleted] = await Promise.all([
    db.user.findMany({ where: who, select: { id: true, workos_user_id: true, email: true } }),
    wasDeleted(db, { id, email }),
  ]);
  return isDeleted || records.some((record) => record.id !== besides && isTheirs(record));
}

/** The sign-in service did not send an invitation. `cause` is its answer. */
export class InvitationNotSent extends Error {
  constructor(cause) {
    super('The invitation was not sent', { cause });
  }
}

/**
 * Takes back what a failed attempt may have sent, so that the next try works: the invitation it got,
 * or, when no answer came, the open one this person sent to this address just now.
 */
async function takeBack(workos, { invitation, email, workosOrgId, workosUserId, since }) {
  try {
    let id = invitation?.id;
    for (const pause of [0, LIMITS.pause]) {
      if (id) break;
      await wait(pause);
      const { data } = await workos.userManagement.listInvitations({ email, organizationId: workosOrgId }).catch(() => ({ data: [] }));
      id = data.find((open) => open.state === 'pending' && open.inviterUserId === workosUserId && Date.parse(open.createdAt) >= since)?.id;
    }
    if (id) await workos.userManagement.revokeInvitation(id);
  } catch (error) {
    console.error('An invitation could not be taken back:', reasonOf(error));
  }
}

/** The service said no, so it made nothing. Without an answer, or with a failure of its own, it may have. */
const isRefusal = (error) => error?.status >= 400 && error.status < 500;

/** Whether only this person can't be invited: the address is taken, or the service refuses it */
export const isAboutThisPerson = (error) => isTaken(error, 'email') || (error instanceof InvitationNotSent && [400, 409, 422].includes(error.cause?.status));

/** Revokes the open invitations of an address to one organization. Throws when the service fails. */
export async function revokeOpenInvitations(workos, { email, workosOrgId }) {
  const { data } = await workos.userManagement.listInvitations({ email, organizationId: workosOrgId });
  for (const { id } of data.filter(({ state }) => state === 'pending')) await workos.userManagement.revokeInvitation(id);
}

/**
 * Invites a person. Their record and app role come first and the email last, because an email can't
 * be unsent. All in one transaction: when the email isn't sent, nothing is kept, and an invitation
 * that was made all the same is revoked.
 * (Not with a delete afterwards: the shared client only marks a person as deleted, and the address
 * would stay taken.)
 *
 * With a `record`, of somebody who never signed in: a new invitation in place of the open one, to the
 * address as it is stored. Only what is given changes in the record.
 * @throws {InvitationNotSent} Or the error of the database, before anything is sent
 */
export async function invitePerson({ db, workos, email: givenEmail, record, firstName = '', lastName = '', role, appRoleId, organizationId, workosOrgId, subOrganizationId, invitedBy, workosUserId }) {
  const info = { invitedBy, invitedAt: new Date().toISOString(), pendingRole: role, invitedToOrganizationId: organizationId };
  const email = record?.email ?? toAddress(givenEmail);
  const begun = Date.now(); // once, also when a taken username makes it start again
  let invitation;
  const update = (tx) => tx.user.update({
    // Only as it was read: they didn't sign in, and nobody else invited them or switched them off since
    where: { id: record.id, updatedAt: record.updatedAt, AND: { workos_user_id: null } },
    data: {
      ...((firstName || lastName) && { firstName, lastName, name: `${firstName} ${lastName}`.trim() }),
      ...(subOrganizationId && { sub_organizationId: subOrganizationId }),
      info: { ...(record.info || {}), ...info },
    },
  });
  const invite = (username) => db.$transaction(async (tx) => {
    const user = record ? await update(tx) : await tx.user.create({
      data: {
        email,
        username,
        firstName,
        lastName,
        name: `${firstName} ${lastName}`.trim() || email.split('@')[0],
        password: 'pending_invitation',
        isActive: false,
        sub_organizationId: subOrganizationId,
        info,
      },
    });
    if (appRoleId) {
      const assignment = { roleId: appRoleId, assignedBy: workosUserId, isActive: true };
      await tx.user_role_assignments.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId } },
        create: { ...assignment, userId: user.id, organizationId },
        update: assignment,
      });
    }

    // Only now that the record is held: another attempt can't have sent one that is revoked here
    if (record) await revokeOpenInvitations(workos, { email, workosOrgId }).catch((error) => { throw new InvitationNotSent(error); });

    // Another attempt for the same address or username was busy until now: too little time is left for this one
    if (Date.now() - begun > LIMITS.wait) throw new InvitationNotSent(Object.assign(new Error('An earlier attempt took too long'), { code: 'waited_too_long' }));

    const since = Date.now() - 60000; // the clock of the service can differ from ours
    try {
      invitation = await workos.userManagement.sendInvitation({
        email, organizationId: workosOrgId, inviterUserId: workosUserId, roleSlug: role, expiresInDays: 7,
      });
    } catch (error) {
      // Looked up before this transaction ends: until then another attempt for the address waits, so
      // that what is found is this one's
      if (!isRefusal(error)) await takeBack(workos, { email, workosOrgId, workosUserId, since });
      throw new InvitationNotSent(error);
    }
    await tx.user.update({ where: { id: user.id }, data: { info: { ...user.info, workos_invitation_id: invitation.id } } });
    return { user, invitation };
  }, { timeout: LIMITS.transaction });
  try {
    return record ? await invite() : await withFreeUsername(email, invite);
  } catch (error) {
    if (invitation) await takeBack(workos, { invitation });
    throw error;
  }
}

/**
 * Invites the people named at a sign-up, at most five. The requested role is never trusted ('owner'
 * falls back to member). Somebody who can't be invited is passed over; when the service or the
 * database fails, the others aren't tried, because each of them would take as long to fail.
 *
 * Whoever asks doesn't learn which addresses have an account already, perhaps with another customer:
 * those are settled like the others, the service is asked something for them too, so that it fails for
 * both, and each address takes at least `turn`.
 *
 * @param {Object} given - As for invitePerson, with `teamInvites` in place of the email and the role
 * @param {number} [given.until] - No invitation starts after this moment
 * @param {number} [given.turn] - The least time for one address, in milliseconds
 * @param {Function} [given.onSettled] - Called with each address there is nothing more to do for
 */
export async function inviteTeam({ teamInvites, until = Infinity, turn = 0, onSettled = () => {}, ...given }) {
  for (const invite of (Array.isArray(teamInvites) ? teamInvites : []).slice(0, 5)) {
    const email = typeof invite?.email === 'string' ? invite.email.trim() : '';
    if (!email) continue;
    if (Date.now() > until) break;
    const turnIsOver = new Promise((resolve) => { setTimeout(resolve, turn); });
    try {
      if (await findByAddress(given.db, email, { select: { id: true } })) {
        await given.workos.userManagement.listInvitations({ email, organizationId: given.workosOrgId }).catch((error) => { throw new InvitationNotSent(error); });
      } else {
        await invitePerson({ ...given, email, role: toAssignableRole(invite.role) || 'member' });
      }
    } catch (error) {
      console.error('Failed to send a team invitation:', reasonOf(error instanceof InvitationNotSent ? error.cause : error));
      if (!isAboutThisPerson(error)) break;
    } finally {
      await turnIsOver;
    }
    onSettled(email);
  }
}
