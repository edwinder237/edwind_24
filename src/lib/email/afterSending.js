import { inTime } from '../inTime.js';

/** How long an answer waits for what is written down about its emails, once they are sent, in milliseconds */
export const WRITE_WAIT_MS = 3000;

/**
 * Waits for such a write. Nothing is done again for one that takes too long.
 *
 * @template T
 * @param {Promise<T>} write - One that doesn't fail
 * @param {() => T} late - What to say in the log, and the result then
 * @returns {Promise<T>}
 */
export const soonWritten = (write, late) => inTime(write, WRITE_WAIT_MS, late);
