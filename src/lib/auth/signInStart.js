/**
 * Starts a sign-in: builds the identity provider's address and the cookie
 * that remembers this browser started it (see signInState.js).
 */

import { WorkOS } from '@workos-inc/node';
import { createSignInState, buildStateCookie } from './signInState.js';

let workos;
const getWorkOS = () => {
  if (!workos) {
    workos = new WorkOS(process.env.WORKOS_API_KEY);
  }
  return workos;
};

/**
 * @param {Object} [options]
 * @param {boolean} [options.retry] - True for the one extra attempt after a return that did not match
 * @returns {{url: string, cookie: string}} Where to send the browser, and the Set-Cookie value to send with it
 */
export function startSignIn({ retry = false, again = false } = {}) {
  const state = createSignInState({ retry, again });

  const url = getWorkOS().userManagement.getAuthorizationUrl({
    provider: 'authkit',
    redirectUri: process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI,
    clientId: process.env.WORKOS_CLIENT_ID,
    state
  });

  return { url, cookie: buildStateCookie(state) };
}
