/**
 * The code that proves an email address, made, emailed and checked by the sign-in service.
 *
 * It is a sign-in with an emailed code: the service marks the address as verified when the code is
 * right, whatever its own setting for verifying addresses says. Asking for a code makes at most an
 * empty account there, without a password. Only the newest code counts, it works once and for ten
 * minutes, and three wrong tries end it.
 *
 * The code, the address and the service's own texts never go into a log or an answer.
 */
import { WorkOS } from '@workos-inc/node';
import { isSameAddress } from '../users/addresses.js';
import { reasonOf } from '../users/newUsers.js';

const TIME_LIMIT = 5000;
let service;

/** The sign-in service, with a time limit: its package has none of its own */
export function signInService() {
  service ??= new WorkOS(process.env.WORKOS_API_KEY, {
    fetchFn: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(TIME_LIMIT) }),
  });
  return service;
}

/** Six digits, however they were typed or pasted; null for anything else */
export function toCode(given) {
  const code = typeof given === 'string' ? given.replace(/[\s-]/g, '') : '';
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * Has a code emailed to an address.
 * @returns {Promise<'sent'|'wait'|'refused'|'unavailable'>} The same for an address with an account and one without
 */
export async function sendCode(workos, email) {
  try {
    await workos.userManagement.createMagicAuth({ email }); // the answer has the code in it: it stays here
    return 'sent';
  } catch (error) {
    console.error('A code could not be sent:', reasonOf(error));
    if (error?.status === 429) return 'wait';
    return [400, 422].includes(error?.status) ? 'refused' : 'unavailable';
  }
}

const REFUSALS = {
  invalid_one_time_code: 'wrong',
  one_time_code_expired: 'old',
  one_time_code_previously_used: 'old',
  one_time_code_too_many_attempts: 'locked',
  // The code was right, and the account needs more than that: so there is one
  organization_selection_required: 'account',
  mfa_enrollment: 'account',
  mfa_challenge: 'account',
  sso_required: 'account',
};

/** The number of the session in an access token, needed to end it */
function sessionIn(accessToken) {
  try {
    return JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()).sid ?? null;
  } catch {
    return null;
  }
}

/**
 * Hands in a code for an address.
 * @returns {Promise<{ user: Object, sessionId: string|null }|{ refused: 'wrong'|'old'|'locked'|'account'|'wait'|'unavailable' }>}
 */
export async function acceptCode(workos, { email, code }) {
  let answer;
  try {
    answer = await workos.userManagement.authenticateWithMagicAuth({ clientId: process.env.WORKOS_CLIENT_ID, email, code });
  } catch (error) {
    const reason = error?.rawData?.code ?? error?.rawData?.error ?? error?.code;
    if (Object.hasOwn(REFUSALS, reason ?? '')) return { refused: REFUSALS[reason] };
    console.error('A code could not be checked:', reasonOf(error));
    return { refused: { 404: 'old', 429: 'wait' }[error?.status] ?? 'unavailable' };
  }
  const { user, accessToken } = answer;
  const sessionId = sessionIn(accessToken);
  if (!isProven(user, email)) {
    console.error('A code was accepted, but the address is not verified');
    await endSession(workos, sessionId);
    return { refused: 'unavailable' };
  }
  return { user, sessionId };
}

/** Whether the sign-in service says that this account has this address, and that it is verified */
export const isProven = (user, email) => user?.emailVerified === true && isSameAddress(user.email, email);

/** Ends a session at the sign-in service that nobody will use */
export async function endSession(workos, sessionId) {
  if (sessionId) await workos.userManagement.revokeSession({ sessionId }).catch((error) => console.error('A session could not be ended:', reasonOf(error)));
}
