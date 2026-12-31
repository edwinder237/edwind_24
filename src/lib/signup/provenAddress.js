/**
 * Telling the sign-in service that an address was proven with a code of ours. Whatever its own
 * settings for verifying addresses are, it then has an account and says that its address is verified.
 * And seeing to it that an account belongs to the person with the address alone, before they come in.
 */
import { randomBytes } from 'node:crypto';
import { WorkOS } from '@workos-inc/node';
import { isSameAddress, toAddress } from '../users/addresses.js';
import { reasonOf } from '../users/newUsers.js';

const TIME_LIMIT = 5000;
/** From making an account at a social sign-in to the way back here takes the service a moment, in milliseconds */
const JUST_MADE = 10000;
let service;

/** A password that nobody knows */
const unknownPassword = () => `Aa1-${randomBytes(32).toString('base64url')}`;

/** The sign-in service, with a time limit: its package has none of its own */
export function signInService() {
  service ??= new WorkOS(process.env.WORKOS_API_KEY, {
    fetchFn: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(TIME_LIMIT) }),
  });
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

/** A second factor is an app that shows codes, for example */
async function removeFactors(workos, userId) {
  const factors = await listOf(workos, userId, 'auth_factors');
  await Promise.all(factors.map(({ id }) => workos.mfa.deleteFactor(id)));
}

/**
 * Anybody can have made an account before the person whose address it has. What they could still have is
 * taken away: the password, every session, and then the second factors, which nobody can add any more
 * without a session. Those would let a stranger in, or keep the person out. Throws at the first step
 * that fails, so call it before anything that lets the person in; it can be done again.
 * @param {{ keepsPassword?: boolean, sessionId?: string }} [own] - What the person just used themselves
 */
async function takeAway(workos, userId, { keepsPassword = false, sessionId } = {}) {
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
  if (known || !isProven(account, email)) await takeAway(workos, account.id);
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
  await takeAway(workos, userId, { keepsPassword: isByPassword });
  return verified(workos, account, account.email);
});

/**
 * Before an account is linked to a record here for the first time. When its address was proven at the
 * sign-in service, and not with a code of ours, what somebody else could have had is still there. Not for
 * somebody who came in with its password, and not for an account that was made in this very sign-in: that
 * one has nothing yet, and nobody waits. Throws when it can't be done: then the account may not be linked,
 * and the next sign-in tries again.
 * @param {Object} user - As the sign-in service describes the person
 * @param {{ isByPassword: boolean, sessionId: string|null }} signIn - The one that just happened
 */
export async function clearBeforeLinking(workos, user, { isByPassword, sessionId }, now = Date.now()) {
  if (isByPassword || now - Date.parse(user.createdAt) < JUST_MADE) return;
  await takeAway(workos, user.id, { sessionId });
}
