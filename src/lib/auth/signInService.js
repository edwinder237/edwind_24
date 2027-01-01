/**
 * The client of the sign-in service, the only one in the app. Its package waits for an answer without end, while the
 * host ends a request after 15 seconds, and the person then gets an error page of the host. So each question has a
 * limit, and all questions of one request together have one. What is over its limit fails like any other question, and
 * each route says what that means. Only an invitation counts its time by itself (invitationService in newUsers.js).
 */
import { WorkOS } from '@workos-inc/node';
import { timeInRequest } from '../api/requestMemory.js';

/** In milliseconds. `request` counts from the start of the request and leaves it time to answer */
export const LIMITS = Object.freeze({ question: 4000, request: 11000 });

/** Without any time left nothing is sent: half a question could still change something there */
const within = (ms) => (ms > 0
  ? AbortSignal.timeout(Math.ceil(ms))
  : AbortSignal.abort(new DOMException('No time is left to ask the sign-in service', 'TimeoutError')));

/** @param {(url: string, options: Object) => number} limitOf - How long a question may take, in milliseconds */
export const serviceWithin = (limitOf) => new WorkOS(process.env.WORKOS_API_KEY, {
  fetchFn: (url, options) => fetch(url, { ...options, signal: within(limitOf(url, options)) })
});

const limitNow = () => Math.min(LIMITS.question, LIMITS.request - timeInRequest());

let service;
export const signInService = () => (service ??= serviceWithin(limitNow));

/** For questions that belong together: from now on they have this long, all of them */
export function signInServiceFor(ms) {
  const start = performance.now();
  return serviceWithin(() => Math.min(limitNow(), ms - (performance.now() - start)));
}
