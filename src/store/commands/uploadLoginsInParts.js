import { LOGINS_PER_REQUEST } from '../../lib/participants/peoplePerRequest.js';
import { refusalText } from '../../utils/refusalText.js';

/**
 * Upload the tool logins of a file in as many requests as it takes, one after the other. When a request fails, the rest
 * is not sent: `stopped` says so, next to what was saved until then.
 *
 * @param {Array<Object>} rows
 * @param {(part: Array<Object>) => Promise<Object>} send - One request; gives the `data` of /api/participants/bulk-upload-credentials
 * @returns {Promise<{ errors: Array, skipped: Array, summary: Object, stopped: string|null }>} `row` counts from 1, in the whole file
 */
export async function uploadLoginsInParts(rows, send) {
  const errors = [];
  const skipped = [];
  const summary = { total: rows.length, created: 0, skipped: 0, failed: 0 };

  for (let start = 0; start < rows.length; start += LOGINS_PER_REQUEST) {
    const inFile = (one) => ({ ...one, row: start + one.row });
    try {
      const data = await send(rows.slice(start, start + LOGINS_PER_REQUEST));
      errors.push(...data.errors.map(inFile));
      skipped.push(...data.skipped.map(inFile));
      for (const count of ['created', 'skipped', 'failed']) summary[count] += data.summary[count];
    } catch (error) {
      // The host's own answer, a text, when a request is over its limit: sending it again wouldn't help
      const isTooLarge = typeof error === 'string' && /^Body exceeded|too large/i.test(error);
      const reason = isTooLarge ? 'The next ones are too large to send: look for a very long value.' : refusalText(error, 'Please try again in a moment.');
      const isSafe = 'You can upload the same file again: a login that is there already is skipped.';
      return { errors, skipped, summary, stopped: `The upload stopped after ${start} of ${rows.length} logins. ${reason} ${isSafe}` };
    }
  }
  return { errors, skipped, summary, stopped: null };
}
