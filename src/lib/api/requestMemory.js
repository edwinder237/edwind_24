/**
 * What is read once per request: a guard and the route after it ask for the same thing, and get the
 * same answer. It ends with the request. Nothing here outlives one, so no server goes on working
 * with what another server changed meanwhile.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

const memory = new AsyncLocalStorage();

/**
 * @param {Function} handler - Next.js API route handler
 * @returns {Function} The same handler, with a memory of its own for each request
 */
export function withRequestMemory(handler) {
  return (req, res) => memory.run(new Map(), () => handler(req, res));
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
  const known = memory.getStore();
  if (!known) return read();
  if (!known.has(key)) known.set(key, read());
  return known.get(key);
}

/** After a change: the next one who asks in this request reads it again */
export function forgetInThisRequest(key) {
  memory.getStore()?.delete(key);
}
