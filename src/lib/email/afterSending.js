/** How long an answer waits for what is written down about its emails, once they are sent, in milliseconds */
export const WRITE_WAIT_MS = 3000;

/**
 * Waits for a write, but not for ever: a database that takes a question and never answers must not hold the answer.
 * The write isn't stopped, and nothing is done again for it.
 *
 * @template T
 * @param {Promise<T>} write - One that doesn't fail
 * @param {() => T} late - Called when it takes too long: what to say in the log, and the result then
 * @returns {Promise<T>}
 */
export async function soonWritten(write, late) {
  let timer;
  const tooLong = new Promise((resolve) => { timer = setTimeout(() => resolve(late()), WRITE_WAIT_MS); });
  try {
    return await Promise.race([write, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}
