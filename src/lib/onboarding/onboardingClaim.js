/**
 * Onboarding claim: one onboarding at a time per person.
 *
 * The person's row (users.info.onboarding) records the onboarding that runs
 * for them:
 *   { claimId, attemptId, state: 'waiting' | 'creating' | 'done', startedAt,
 *     workosOrgId?, organizationId?, subOrganizationId?, signup?, invited? }
 * 'waiting' is what a sign-up leaves when it makes the person ('signup' says
 * which one), and 'invited' the first team (firstTeam.js).
 * A claim is taken with a compare-and-set on the row's updatedAt, so of two
 * requests at the same moment exactly one wins. A claim left 'creating' for
 * longer than CLAIM_STALE_MS can be taken over the same way; the takeover
 * keeps the attemptId (used for the sign-in provider's idempotency key) and
 * the recorded ids. A claim whose request failed is let go, so that a retry
 * doesn't have to wait. Every write of the record is conditional the same way,
 * and is refused when the claim is no longer the caller's.
 *
 * Nothing outside onboarding writes info.onboarding: the other routes that
 * write a person's info keep the fields they do not name. Answers that send
 * info leave it out (publicUserInfo).
 */

import { randomUUID } from 'node:crypto';
import { ConflictError } from '../errors/index.js';
import { reasonOf } from '../users/newUsers.js';

export const CLAIM_STALE_MS = 2 * 60 * 1000;
const MAX_WRITE_TRIES = 3;

export const ALREADY_MEMBER_MESSAGE = 'You already belong to an organisation';
export const NOT_RESUMABLE_MESSAGE = 'This onboarding cannot be continued. Please contact support.';
export const IN_PROGRESS_MESSAGE = 'Onboarding is already in progress. Please try again in a moment.';

/** The onboarding record of a person row, or null. */
export function onboardingOf(user) {
  const info = user?.info;
  const record = info && typeof info === 'object' && !Array.isArray(info) ? info.onboarding : null;
  return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
}

/** A person's info as answers show it: without the onboarding record, the memberships that just ended, who switched them off, the mark of their sign-ins, and their places elsewhere. */
export function publicUserInfo(info) {
  if (!info || typeof info !== 'object' || Array.isArray(info)) return info ?? {};
  const { onboarding, endedMemberships, switchedOffBy, signInMark, places, ...shown } = info;
  return shown;
}

const readRow = (db, userId) =>
  db.user.findUnique({ where: { id: userId }, select: { id: true, updatedAt: true, info: true, sub_organizationId: true } });

const isFresh = (record, now) =>
  record?.state === 'creating' && now - new Date(record.startedAt).getTime() < CLAIM_STALE_MS;

/** The claim was lost to another request: stop, create nothing more. */
export class ClaimLostError extends ConflictError {
  constructor() {
    super(IN_PROGRESS_MESSAGE);
    this.name = 'ClaimLostError';
  }
}

/**
 * Takes the onboarding claim for a person.
 * @returns {Promise<{ claimId: string, attemptId: string, record: Object }>}
 * @throws {ConflictError} when another onboarding runs for them now
 */
export async function claimOnboarding(db, userId, { now = Date.now() } = {}) {
  // Condition: if the row only changed because of an unrelated write (a
  // sign-in), read it again and try once more before refusing
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const row = await readRow(db, userId);
    if (!row) throw new ConflictError('User not found');
    const previous = onboardingOf(row);
    // One onboarding per person: who left the organisation, or whose
    // organisation is gone, doesn't start another by themselves
    if (previous?.state === 'done') throw new ConflictError(row.sub_organizationId ? ALREADY_MEMBER_MESSAGE : NOT_RESUMABLE_MESSAGE);
    if (isFresh(previous, now)) throw new ConflictError(IN_PROGRESS_MESSAGE);

    const record = {
      ...previous,
      claimId: randomUUID(),
      attemptId: previous?.attemptId ?? randomUUID(),
      state: 'creating',
      startedAt: new Date(now).toISOString(),
    };
    const { count } = await db.user.updateMany({
      where: { id: userId, updatedAt: row.updatedAt },
      data: { info: { ...(row.info || {}), onboarding: record } },
    });
    if (count === 1) return { claimId: record.claimId, attemptId: record.attemptId, record };
  }
  throw new ConflictError(IN_PROGRESS_MESSAGE);
}

/**
 * The current record, if the claim is still the caller's.
 * @throws {ClaimLostError}
 */
export async function assertClaim(db, userId, claimId) {
  const row = await readRow(db, userId);
  const record = onboardingOf(row);
  if (!record || record.claimId !== claimId || record.state !== 'creating') throw new ClaimLostError();
  return { row, record };
}

/**
 * Records progress (merged into the record), only while the claim is the
 * caller's. Extra fields for the person's row (e.g. info flags) may be given.
 * @param {Object} patch - Fields of the onboarding record
 * @param {Object} [infoPatch] - Other info fields to set
 */
export async function recordProgress(db, userId, claimId, patch, infoPatch = {}) {
  for (let attempt = 0; attempt < MAX_WRITE_TRIES; attempt += 1) {
    const { row, record } = await assertClaim(db, userId, claimId);
    const { count } = await db.user.updateMany({
      where: { id: userId, updatedAt: row.updatedAt },
      data: { info: { ...(row.info || {}), ...infoPatch, onboarding: { ...record, ...patch } } },
    });
    if (count === 1) return;
  }
  throw new ClaimLostError();
}

/** Lets go of the claim after a failure: the next try can go on at once, with everything recorded so far. */
export async function releaseClaim(db, userId, claimId) {
  try {
    await recordProgress(db, userId, claimId, { startedAt: new Date(0).toISOString() });
  } catch (error) {
    if (!(error instanceof ClaimLostError)) console.error('An onboarding claim could not be let go:', reasonOf(error));
  }
}
