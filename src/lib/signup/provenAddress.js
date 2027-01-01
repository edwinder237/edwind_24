/**
 * Telling the sign-in service that an address was proven with a code of ours. Whatever its own
 * settings for verifying addresses are, it then has an account and says that its address is verified.
 * And seeing to it that an account belongs to the person with the address alone, before they come in.
 */
import { randomBytes } from 'node:crypto';
import { WorkOS } from '@workos-inc/node';
import { logFailure } from '../errors/errorLog.js';
import { isSameAddress, toAddress } from '../users/addresses.js';
import { reasonOf } from '../users/newUsers.js';

/** For one question, and for all that is taken away together, in milliseconds. A request can count on 15 seconds */
const TIME_LIMIT = 5000;
const CLEAN_UP_LIMIT = 8000;
/** From making an account to the way back here takes the service a moment, in milliseconds */
const JUST_MADE = 10000;
/** The ways to sign in that say themselves whose address it is. Not a password, and not what we don't know */
const PROVES_ADDRESS = /OAuth$|^SSO$|^MagicAuth$/;
let service;

/** A password that nobody knows */
const unknownPassword = () => `Aa1-${randomBytes(32).toString('base64url')}`;

const withLimits = (...whole) => new WorkOS(process.env.WORKOS_API_KEY, {
  fetchFn: (url, options) => fetch(url, { ...options, signal: AbortSignal.any([AbortSignal.timeout(TIME_LIMIT), ...whole]) }),
});

/** The sign-in service, with a time limit: its package has none of its own */
export function signInService() {
  service ??= withLimits();
  return service;
}

/** Whether the sign-in service says that this account has this address, and that it is verified */
export const isProven = (user, email) => user?.emailVerified === true && isSameAddress(user.email, email);

/** Asks the service something; when it can't, the person is told to try again */
async function ask(question) {
  try {
    return await question();
  } catch (error) {
    console.error('The sign-in service could not confirm an address:', reasonOf(error));
    return { refused: 'unavailable' };
  }
}

async function find(workos, email) {
  const { data } = await workos.userManagement.listUsers({ email: toAddress(email) });
  return data.find((user) => isSameAddress(user.email, email)) ?? null;
}

/** What the service answers is what counts, not what it was told */
async function verified(workos, account, email) {
  const user = isProven(account, email) ? account : await workos.userManagement.updateUser({ userId: account.id, emailVerified: true });
  if (isProven(user, email)) return { account: user };
  console.error('The sign-in service was told that an address is verified, but does not say so');
  return { refused: 'unavailable' };
}

/**
 * The account that the service has for an address.
 * @returns {Promise<{ account: Object|null }|{ refused: 'unavailable' }>}
 */
export const accountFor = (workos, email) => ask(async () => ({ account: await find(workos, email) }));

/** All of one kind that the service has for an account. Its package has no call that lists the sessions */
async function listOf(workos, userId, kind) {
  const path = `/user_management/users/${encodeURIComponent(userId)}/${kind}`;
  const found = [];
  for (let after; after !== null;) {
    const { data: { data, list_metadata: more } } = await workos.get(path, { query: { limit: 100, ...(after && { after }) } });
    found.push(...data);
    after = more?.after ?? null;
  }
  return found;
}

async function endSessions(workos, userId, ownId) {
  const open = (await listOf(workos, userId, 'sessions')).filter(({ id, status }) => status === 'active' && id !== ownId);
  await Promise.all(open.map(({ id }) => workos.userManagement.revokeSession({ sessionId: id })));
}

/**
 * Ends every session that an account has at the sign-in service. One that is left there makes a new sign-in without a password.
 * @returns {Promise<boolean>} Whether all of them ended
 */
export async function endSessionsAtService(userId) {
  try {
    await endSessions(withLimits(AbortSignal.timeout(CLEAN_UP_LIMIT)), userId);
    return true;
  } catch (error) {
    logFailure('The sessions at the sign-in service could not be ended:', error);
    return false;
  }
}

/** The sessions that were just ended, by their id: { at, ending } */
const justEnded = new Map();
const REMEMBERED = 60 * 1000;

/**
 * Ends one session at the sign-in service: there, a sign-in that ran out here would start again without a password.
 * The requests of a page find that at the same moment, or shortly after each other: one of them asks.
 * @returns {Promise<boolean>} Whether it ended
 */
export function endSessionAtService(sessionId) {
  const now = Date.now();
  for (const [id, { at }] of justEnded) if (now - at >= REMEMBERED) justEnded.delete(id);
  if (!justEnded.has(sessionId)) {
    const ending = signInService().userManagement.revokeSession({ sessionId }).then(() => true, (error) => {
      if (error?.status === 404) return true;
      justEnded.delete(sessionId); // the next one asks again
      logFailure('A session at the sign-in service could not be ended:', error);
      return false;
    });
    justEnded.set(sessionId, { at: now, ending });
  }
  return justEnded.get(sessionId).ending;
}

/** A second factor is an app that shows codes, for example */
async function removeFactors(workos, userId) {
  const factors = await listOf(workos, userId, 'auth_factors');
  await Promise.all(factors.map(({ id }) => workos.mfa.deleteFactor(id)));
}

/**
 * Anybody can have made an account before the person whose address it has. What they could still have is
 * taken away: the password, every session, and then the second factors, which nobody can add any more
 * without a session. Those would let a stranger in, or keep the person out. Throws at the first step
 * that fails, or when all of it takes too long, so call it before anything that lets the person in; it
 * can be done again.
 * @param {{ keepsPassword?: boolean, sessionId?: string }} [own] - What the person just used themselves
 */
async function takeAway(userId, { keepsPassword = false, sessionId } = {}) {
  const workos = withLimits(AbortSignal.timeout(CLEAN_UP_LIMIT));
  if (!keepsPassword) await workos.userManagement.updateUser({ userId, password: unknownPassword() });
  await endSessions(workos, userId, sessionId);
  await removeFactors(workos, userId);
}

/**
 * Makes the address of a sign-up a verified one: of the account that is there, or of a new one, which
 * has no password yet. Somebody else may have made the one that is there: nothing of it stays, and the
 * last step of the sign-up sets their own password.
 * @returns {Promise<{ account: Object }|{ refused: 'unavailable' }>}
 */
export const proveAccount = (workos, email, known) => ask(async () => {
  const account = known ?? await workos.userManagement.createUser({ email: toAddress(email), emailVerified: true }).catch(async (error) => {
    const made = await find(workos, email); // by another request, just now
    if (made) return made;
    throw error;
  });
  if (known || !isProven(account, email)) await takeAway(account.id);
  return verified(workos, account, email);
});

/**
 * The same for somebody who is signed in, only when it is the address of their own account.
 * @returns {Promise<{ account: Object }|{ refused: 'account'|'unavailable' }>}
 */
export const proveOwnAccount = (workos, userId, email) => ask(async () => {
  const account = await workos.userManagement.getUser(userId);
  return isSameAddress(account.email, email) ? verified(workos, account, email) : { refused: 'account' };
});

/**
 * The same for somebody who came to their first sign-in here. They keep a password that they just typed
 * in. When a step fails the address stays unverified, and it can be tried again.
 * @param {Object} pass - As read from the cookie (arrivalPass.js)
 * @returns {Promise<{ account: Object }|{ refused: 'unavailable' }>}
 */
export const proveArrival = (workos, { userId, isByPassword }, account) => ask(async () => {
  await takeAway(userId, { keepsPassword: isByPassword });
  return verified(workos, account, account.email);
});

/** Whether an account was made in this very sign-in: then nobody else can have anything of it */
const isJustMade = (user) => Date.now() - Date.parse(user.createdAt) < JUST_MADE;

/**
 * Whether somebody who comes in for the first time first needs a code (arrival.js), although the service
 * calls their address verified. A password may be the one of whoever made the account; until it is taken
 * away, below, that one could come in before the person with the address does.
 * @param {Object} user - As the sign-in service describes the person
 * @param {string} [method] - How they signed in
 */
export const needsCode = (user, method) => !PROVES_ADDRESS.test(method) && !isJustMade(user);

/**
 * Before an account is linked to a record here for the first time. When its address was proven at the
 * sign-in service, and not with a code of ours, what somebody else could have had is still there.
 * @param {string|null} sessionId - Of the sign-in that just happened
 * @returns {Promise<boolean>} Whether it is theirs alone now. If not the account may not be linked, and the
 *   next sign-in tries again
 */
export async function clearBeforeLinking(user, sessionId) {
  try {
    if (!isJustMade(user)) await takeAway(user.id, { sessionId });
    return true;
  } catch (error) {
    console.error('[sign-in] No session: what was on the account before could not be taken away:', reasonOf(error));
    return false;
  }
}
