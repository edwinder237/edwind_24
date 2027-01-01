/**
 * What is read once per request: a guard and the route after it ask for the same thing, and get the
 * same answer. It ends with the request. Nothing here outlives one, so no server goes on working
 * with what another server changed meanwhile.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

const memory = new AsyncLocalStorage();

/**
 * @param {Function} handler - Next.js API route handler, or a page's getServerSideProps
 * @returns {Function} The same handler, with a memory of its own for each request
 */
export function withRequestMemory(handler) {
  return (...given) => memory.run({ startedAt: performance.now(), answers: new Map() }, () => handler(...given));
}

/** How long this request has been running, in milliseconds. Outside a request it is 0 */
export function timeInRequest() {
  const known = memory.getStore();
  return known ? performance.now() - known.startedAt : 0;
}

/**
 * The answer from earlier in this request, or a new one. Outside a request it is always a new one.
 *
 * @template T
 * @param {string} key - What is asked for
 * @param {() => Promise<T>} read
 * @returns {Promise<T>}
 */
export function oncePerRequest(key, read) {
  const known = memory.getStore()?.answers;
  if (!known) return read();
  if (!known.has(key)) known.set(key, read());
  return known.get(key);
}

/** After a change: the next one who asks in this request reads it again */
export function forgetInThisRequest(key) {
  memory.getStore()?.answers.delete(key);
}
