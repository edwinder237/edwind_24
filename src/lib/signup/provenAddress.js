/**
 * Telling the sign-in service that an address was proven with a code of ours. Whatever its own
 * settings for verifying addresses are, it then has an account and says that its address is verified.
 */
import { randomBytes } from 'node:crypto';
import { WorkOS } from '@workos-inc/node';
import { isSameAddress, toAddress } from '../users/addresses.js';
import { reasonOf } from '../users/newUsers.js';

const TIME_LIMIT = 5000;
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
async function verified(workos, account, email, more = {}) {
  const user = isProven(account, email) ? account : await workos.userManagement.updateUser({ userId: account.id, emailVerified: true, ...more });
  if (isProven(user, email)) return { account: user };
  console.error('The sign-in service was told that an address is verified, but does not say so');
  return { refused: 'unavailable' };
}

/**
 * The account that the service has for an address.
 * @returns {Promise<{ account: Object|null }|{ refused: 'unavailable' }>}
 */
export const accountFor = (workos, email) => ask(async () => ({ account: await find(workos, email) }));

/**
 * Makes the address of a sign-up a verified one: of the account that is there, or of a new one, which
 * has no password yet. If the account that is there was never verified, somebody else may have made it:
 * its password is replaced by one that nobody knows, until the last step sets their own.
 * @returns {Promise<{ account: Object }|{ refused: 'unavailable' }>}
 */
export const proveAccount = (workos, email, known) => ask(async () => {
  const account = known ?? await workos.userManagement.createUser({ email: toAddress(email), emailVerified: true }).catch(async (error) => {
    const made = await find(workos, email); // by another request, just now
    if (made) return made;
    throw error;
  });
  return verified(workos, account, email, { password: unknownPassword() });
});

/**
 * The same for somebody who is signed in, only when it is the address of their own account.
 * @returns {Promise<{ account: Object }|{ refused: 'account'|'unavailable' }>}
 */
export const proveOwnAccount = (workos, userId, email) => ask(async () => {
  const account = await workos.userManagement.getUser(userId);
  return isSameAddress(account.email, email) ? verified(workos, account, email) : { refused: 'account' };
});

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

async function endSessions(workos, userId) {
  const open = (await listOf(workos, userId, 'sessions')).filter(({ status }) => status === 'active');
  await Promise.all(open.map(({ id }) => workos.userManagement.revokeSession({ sessionId: id })));
}

/** A second factor is an app that shows codes, for example */
async function removeFactors(workos, userId) {
  const factors = await listOf(workos, userId, 'auth_factors');
  await Promise.all(factors.map(({ id }) => workos.mfa.deleteFactor(id)));
}

/**
 * The same for somebody who came to their first sign-in here. Anybody can have made that account before
 * them, so what they could still have is taken away first: a password, unless it was just typed in, every
 * session, and then the second factors, which nobody can add any more without a session. Those would let
 * a stranger in, or keep the person out. When one of these steps fails the address stays unverified, and
 * it can be tried again.
 * @param {Object} pass - As read from the cookie (arrivalPass.js)
 * @returns {Promise<{ account: Object }|{ refused: 'unavailable' }>}
 */
export const proveArrival = (workos, { userId, isByPassword }, account) => ask(async () => {
  if (!isByPassword) await workos.userManagement.updateUser({ userId, password: unknownPassword() });
  await endSessions(workos, userId);
  await removeFactors(workos, userId);
  return verified(workos, account, account.email);
});
