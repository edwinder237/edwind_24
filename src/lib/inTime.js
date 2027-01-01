/**
 * Waits for something, but not for ever: a database that takes a question and never answers must not hold the answer,
 * and the client's own limit for a transaction only looks at the clock once the question is answered.
 * What was waited for isn't stopped.
 *
 * @template T
 * @param {Promise<T>} work
 * @param {number} most - Milliseconds
 * @param {() => T} late - Called when it takes longer: gives the result then, or throws
 * @returns {Promise<T>}
 */
export async function inTime(work, most, late) {
  let timer;
  const tooLong = new Promise((resolve) => { timer = setTimeout(resolve, most); }).then(late);
  try {
    return await Promise.race([work, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}
