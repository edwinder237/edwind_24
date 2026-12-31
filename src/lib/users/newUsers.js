/**
 * New people: a username that is free, and nothing half-made when a step fails.
 * The database client and the sign-in service are passed in, for tests.
 */
import { randomBytes } from 'node:crypto';

const TRIES = 5;
/** How long the sign-in service may take to send an invitation */
const SENDING_MS = 15000;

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

/** The sign-in service did not send an invitation. `cause` is its answer. */
export class InvitationNotSent extends Error {
  constructor(cause) {
    super('The invitation was not sent', { cause });
  }
}

/**
 * Invites a person. Their record and app role come first and the email last, because an email can't
 * be taken back. All in one transaction: when the email isn't sent, nothing is kept.
 * (Not with a delete afterwards: the shared client only marks a person as deleted, and the address
 * would stay taken.)
 * @throws {InvitationNotSent} Or the error of the database, before anything is sent
 */
export async function invitePerson({ db, workos, email, firstName = '', lastName = '', role, appRoleId, organizationId, workosOrgId, subOrganizationId, invitedBy, workosUserId }) {
  const info = { invitedBy, invitedAt: new Date().toISOString(), pendingRole: role, invitedToOrganizationId: organizationId };
  return withFreeUsername(email, (username) => db.$transaction(async (tx) => {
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

    const invitation = await workos.userManagement.sendInvitation({
      email, organizationId: workosOrgId, inviterUserId: workosUserId, roleSlug: role, expiresInDays: 7,
    }).catch((error) => { throw new InvitationNotSent(error); });
    await tx.user.update({ where: { id: user.id }, data: { info: { ...info, workos_invitation_id: invitation.id } } });
    return { user, invitation };
  }, { timeout: SENDING_MS }));
}
