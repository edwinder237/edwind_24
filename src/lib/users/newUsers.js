/**
 * New people: a username that is free, and nothing half-made when a step fails.
 * The database client and the sign-in service are passed in, for tests.
 */
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkOS } from '@workos-inc/node';

const TRIES = 5;
/** How long one request about an invitation may take, and how long the database waits for all of it */
export const REQUEST_MS = 6000;
const TRANSACTION_MS = 15000;
const LOOK_AGAIN_MS = 1500;

/**
 * The sign-in service for invitations. Its package has no time limit of its own; here a request is
 * cut off well before the database gives up waiting.
 */
export function invitationService(requestMs = REQUEST_MS) {
  return new WorkOS(process.env.WORKOS_API_KEY, {
    fetchFn: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(requestMs) }),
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

/** Creates a person, with a username that is free */
export function createUser(db, data) {
  return withFreeUsername(data.email, (username) => db.user.create({ data: { ...data, username } }));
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
    if (!made) console.error('No record could be made at sign-in:', error);
    return Boolean(made);
  }
}

/** Whether this person had a record that was deleted. The other look-ups leave deleted records out. */
export async function wasDeleted(db, user) {
  const record = await db.user.findFirst({
    where: { deletedAt: { not: null }, OR: [{ workos_user_id: user.id }, { email: user.email }] },
    select: { id: true },
  });
  return Boolean(record);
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
    for (const pause of [0, LOOK_AGAIN_MS]) {
      if (id) break;
      await wait(pause);
      const { data } = await workos.userManagement.listInvitations({ email, organizationId: workosOrgId }).catch(() => ({ data: [] }));
      id = data.find((open) => open.state === 'pending' && open.inviterUserId === workosUserId && Date.parse(open.createdAt) >= since)?.id;
    }
    if (id) await workos.userManagement.revokeInvitation(id);
  } catch (error) {
    console.error('An invitation could not be taken back:', error?.message);
  }
}

/** The service said no, so it made nothing. Without an answer, or with a failure of its own, it may have. */
const isRefusal = (error) => error instanceof InvitationNotSent && error.cause?.status >= 400 && error.cause.status < 500;

/**
 * Invites a person. Their record and app role come first and the email last, because an email can't
 * be unsent. All in one transaction: when the email isn't sent, nothing is kept, and an invitation
 * that was made all the same is revoked.
 * (Not with a delete afterwards: the shared client only marks a person as deleted, and the address
 * would stay taken.)
 * @throws {InvitationNotSent} Or the error of the database, before anything is sent
 */
export async function invitePerson({ db, workos, email, firstName = '', lastName = '', role, appRoleId, organizationId, workosOrgId, subOrganizationId, invitedBy, workosUserId }) {
  const info = { invitedBy, invitedAt: new Date().toISOString(), pendingRole: role, invitedToOrganizationId: organizationId };
  let since; // set once the service was asked
  let invitation;
  const invite = (username) => db.$transaction(async (tx) => {
    const user = await tx.user.create({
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
    if (appRoleId) await tx.user_role_assignments.create({ data: { userId: user.id, roleId: appRoleId, organizationId, assignedBy: workosUserId } });

    since = Date.now() - 60000; // the clock of the service can differ from ours
    invitation = await workos.userManagement.sendInvitation({
      email, organizationId: workosOrgId, inviterUserId: workosUserId, roleSlug: role, expiresInDays: 7,
    }).catch((error) => { throw new InvitationNotSent(error); });
    await tx.user.update({ where: { id: user.id }, data: { info: { ...info, workos_invitation_id: invitation.id } } });
    return { user, invitation };
  }, { timeout: TRANSACTION_MS });
  try {
    return await withFreeUsername(email, invite);
  } catch (error) {
    if (since && !isRefusal(error)) await takeBack(workos, { invitation, email, workosOrgId, workosUserId, since });
    throw error;
  }
}
