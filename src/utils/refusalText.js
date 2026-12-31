/**
 * What to tell the person when a request failed.
 *
 * A refusal (400 to 499) comes with a sentence written for them, in `message` or
 * `error`: that sentence is shown. For anything else, a 500 or a lost connection,
 * the caller's own general text stays.
 *
 * @param {{status?: number|string, data?: {message?: string, error?: string}}} failure - What an
 *   RTK Query mutation rejects with, or a fetch answer's status and its body
 * @param {string} generalText - Shown when the server gave no reason of its own
 */
export const refusalText = (failure, generalText) =>
  (failure?.status >= 400 && failure.status < 500 && (failure.data?.message || failure.data?.error)) || generalText;
