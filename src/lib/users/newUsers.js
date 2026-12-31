/**
 * New people: a username that is free, and nothing half-made when a step fails.
 * The database client and the sign-in service are passed in, for tests.
 */
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkOS } from '@workos-inc/node';
import { toAssignableRole } from '../auth/assignableRoles.js';
import { holdPerson } from '../organization/organizationPeople.js';
import { findByAddress, inAnyCapitals, isSameAddress, toAddress } from './addresses.js';

/** What a log says of a failure: a status or a code, never the message, which can name a person */
export const reasonOf = (error) => [error?.status, error?.rawData?.code ?? error?.code ?? error?.cause?.name].filter(Boolean).join(' ') || error?.name || 'unknown';

const TRIES = 5;
/**
 * How long the sign-in service may take, in milliseconds. Without any answer an invitation ends after 10
 * seconds: the send, two look-ups with a pause between, and the revoking. That fits in the 15 seconds a
 * request can count on.
 */
export const LIMITS = Object.freeze({ send: 4500, other: 1500, pause: 1000 });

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

/** The person as this attempt left them: not changed since, and not signed in */
const asLeft = ({ id, updatedAt }) => ({ id, updatedAt, AND: [{ workos_user_id: null }] });

/** Everything in the database that can point to a person */
const POINTING = { projects: true, organization_memberships: true, role_assignments: true, permission_overrides: true, calendar_integrations: true };

/**
 * Takes a new record back, as if it had never been there. It is really deleted: the shared client would only mark
 * it as deleted, and the address would stay taken. Only when it is as this attempt left it, nobody signed in with
 * it, and nothing points to it but the app role this attempt gave. Otherwise it stays, as an invited person.
 */
function takeBackRecord(db, { user, assignment, organizationId }) {
  return db.$transaction(async (tx) => {
    // From here on nobody changes it, signs in with it or makes anything that points to it
    await holdPerson(tx, user.id);
    const found = await tx.user.findUnique({ where: asLeft(user), select: { _count: { select: POINTING } } });
    if (!found) return;
    const own = assignment ? await tx.user_role_assignments.count({ where: { userId: user.id, organizationId, ...assignment } }) : 0;
    if (Object.values(found._count).reduce((sum, count) => sum + count, 0) !== own) return;
    await tx.$executeRaw`DELETE FROM "users" WHERE "id" = ${user.id}`; // and that app role with it
  });
}

/**
 * Puts a record that was there before back as it was, unless the person was changed or signed in since. Their app
 * role too, unless somebody gave or took one since: that doesn't move the record of the person, so it is looked at itself
 */
function putRecordBack(db, { user, before, assignment, organizationId }) {
  return db.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({ where: asLeft(user), data: { ...before.user, info: before.user.info ?? {} } });
    if (count === 0 || !assignment) return;
    const where = { userId: user.id, organizationId, ...assignment };
    if (before.assignment) await tx.user_role_assignments.updateMany({ where, data: before.assignment });
    else await tx.user_role_assignments.deleteMany({ where });
  });
}

/**
 * Invites a person. Their record and app role come first and the email last, because an email can't
 * be unsent. Nothing is held while the sign-in service is asked: whoever invites the same person
 * meanwhile finds the record, and is told that an invitation has just been sent. When the email isn't
 * sent, the record goes again, and an invitation that was made all the same is revoked. Should that
 * fail too, they stay in the list as invited, and can be invited again.
 *
 * With a `record`, of somebody who never signed in: a new invitation in place of the open one, to the
 * address as it is stored. Only what is given changes in the record.
 * @throws {InvitationNotSent} Or the error of the database, before anything is sent
 */
export async function invitePerson({ db, workos, email: givenEmail, record, firstName = '', lastName = '', role, appRoleId, organizationId, workosOrgId, subOrganizationId, invitedBy, workosUserId }) {
  const info = { invitedBy, invitedAt: new Date().toISOString(), pendingRole: role, invitedToOrganizationId: organizationId };
  const email = record?.email ?? toAddress(givenEmail);
  const assignment = appRoleId ? { roleId: appRoleId, assignedBy: workosUserId, isActive: true, assignedAt: new Date() } : null;
  const update = (tx) => tx.user.update({
    // Only as it was read: they didn't sign in, and nobody else invited them or switched them off since
    where: asLeft(record),
    data: {
      ...((firstName || lastName) && { firstName, lastName, name: `${firstName} ${lastName}`.trim() }),
      ...(subOrganizationId && { sub_organizationId: subOrganizationId }),
      info: { ...(record.info || {}), ...info },
    },
  });
  const write = (username) => db.$transaction(async (tx) => {
    if (record) await holdPerson(tx, record.id); // what is kept to be put back is what is written over
    const before = record ? {
      user: await tx.user.findUnique({ where: { id: record.id }, select: { firstName: true, lastName: true, name: true, sub_organizationId: true, info: true } }),
      assignment: await tx.user_role_assignments.findFirst({ where: { userId: record.id, organizationId }, select: { roleId: true, assignedBy: true, isActive: true, assignedAt: true } }),
    } : null;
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
    if (assignment) {
      await tx.user_role_assignments.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId } },
        create: { ...assignment, userId: user.id, organizationId },
        update: assignment,
      });
    }
    return { user, before };
  });
  const { user, before } = record ? await write() : await withFreeUsername(email, write);

  let invitation;
  let isAsked = false;
  const since = Date.now() - 60000; // the clock of the service can differ from ours
  try {
    if (record) await revokeOpenInvitations(workos, { email, workosOrgId });
    isAsked = true;
    invitation = await workos.userManagement.sendInvitation({
      email, organizationId: workosOrgId, inviterUserId: workosUserId, roleSlug: role, expiresInDays: 7,
    });
  } catch (error) {
    // Looked up while the record is still there: until it goes, nobody else invites this address, so that what is found is this one's
    if (isAsked && !isRefusal(error)) await takeBack(workos, { email, workosOrgId, workosUserId, since });
    await (before ? putRecordBack : takeBackRecord)(db, { user, before, assignment, organizationId }).catch((failure) => { console.error('An invitation that was not sent is still in the list:', reasonOf(failure)); });
    throw new InvitationNotSent(error);
  }

  // Somebody removed them, switched them off or changed them while the email went out: then it doesn't count
  const noted = await db.user.updateMany({ where: asLeft(user), data: { info: { ...user.info, workos_invitation_id: invitation.id } } })
    .catch((error) => { console.error('An invitation was sent, but not noted:', reasonOf(error)); throw error; });
  if (noted.count === 0 && !(await db.user.findUnique({ where: { id: user.id }, select: { workos_user_id: true } }))?.workos_user_id) {
    await takeBack(workos, { invitation });
    throw Object.assign(new Error('The person was changed at the same moment'), { code: 'P2025' });
  }
  return { user, invitation };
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
