/**
 * The first team: the people named at a sign-up or an onboarding. The page asks for them in a request
 * of its own once the organisation is there, so that the emails don't hold up the answer.
 *
 * Only the person who made the organisation can, on the first day, and for at most five addresses in
 * all. Their onboarding record notes each address (a fingerprint of it): 'asked' before anything is
 * sent, 'settled' when there is nothing more to do. So nobody is invited a second time, and what
 * failed can be tried again. Everybody else is invited on the page for that.
 *
 * The answer, the time it takes and the notes are the same whether an address has an account here
 * already or not: see inviteTeam.
 */
import { ConflictError, ForbiddenError } from '../errors/index.js';
import { hash } from '../crypto/index.js';
import { toAddress } from '../users/addresses.js';
import { inviteTeam } from '../users/newUsers.js';
import { onboardingOf } from './onboardingClaim.js';

export const FIRST_TEAM_LIMIT = 5;
const FIRST_DAY = 24 * 60 * 60 * 1000;
const TRIES = 3;
/** The time for one address, in milliseconds: longer than an invitation usually takes */
export const TURN = 1000;

const keyOf = (email) => hash(toAddress(email));

/** Changes the notes in the record, whatever else is written to the person's row at the same moment */
async function note(db, workosUserId, organizationId, change, now) {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const row = await db.user.findUnique({ where: { workos_user_id: workosUserId }, select: { id: true, updatedAt: true, info: true } });
    const record = onboardingOf(row);
    const since = now - Date.parse(row?.info?.onboardedAt);
    if (record?.state !== 'done' || record.organizationId !== organizationId || !(since < FIRST_DAY)) {
      throw new ForbiddenError('This is only possible right after the sign-up.');
    }
    const invited = change(record.invited ?? {});
    const { count } = await db.user.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { info: { ...row.info, onboarding: { ...record, invited } } },
    });
    if (count === 1) return { row, record, invited };
  }
  throw new ConflictError('Please try again in a moment.');
}

/**
 * @param {Object} args
 * @param {Object} args.db - Prisma client
 * @param {Object} args.workos - The sign-in service for invitations
 * @param {string} args.workosUserId - From the verified session
 * @param {Object} args.organization - { organizationId, workosOrgId }, as the session check found it
 * @param {Array} args.teamInvites - [{ email, role }]
 * @param {number} [args.until] - No invitation starts after this moment
 * @param {number} [args.turn] - The least time for one address, in milliseconds
 * @returns {Promise<{ left: number }>} How many failed, or were not begun in time
 */
export async function inviteFirstTeam({ db, workos, workosUserId, organization: { organizationId, workosOrgId }, teamInvites, until, turn = TURN, now = Date.now() }) {
  const wanted = new Map();
  for (const invite of Array.isArray(teamInvites) ? teamInvites.slice(0, FIRST_TEAM_LIMIT) : []) {
    if (typeof invite?.email === 'string' && invite.email.trim()) wanted.set(keyOf(invite.email), { email: invite.email.trim(), role: invite.role });
  }
  if (wanted.size === 0) return { left: 0 };

  const { row, record, invited } = await note(db, workosUserId, organizationId, (known) => {
    const added = [...wanted.keys()].filter((key) => !Object.hasOwn(known, key)).slice(0, Math.max(0, FIRST_TEAM_LIMIT - Object.keys(known).length));
    return { ...known, ...Object.fromEntries(added.map((key) => [key, 'asked'])) };
  }, now);

  const open = [...wanted].filter(([key]) => invited[key] === 'asked');
  if (open.length === 0) return { left: 0 };
  const settled = {};
  await inviteTeam({
    db, workos, teamInvites: open.map(([, invite]) => invite), organizationId, workosOrgId,
    subOrganizationId: record.subOrganizationId, invitedBy: row.id, workosUserId, until, turn,
    onSettled: (email) => { settled[keyOf(email)] = 'settled'; },
  });
  await note(db, workosUserId, organizationId, (known) => ({ ...known, ...settled }), now);
  return { left: open.length - Object.keys(settled).length };
}
