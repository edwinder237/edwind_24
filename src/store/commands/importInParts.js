import { PEOPLE_PER_REQUEST } from '../../lib/participants/peoplePerRequest.js';

/**
 * Import people in as many requests as it takes, one after the other. When a request fails, the rest is not sent:
 * the result says so, next to what was saved until then, and in `summary.stopped` as one text.
 *
 * @param {Array<Object>} people
 * @param {(part: Array<Object>) => Promise<{data: Object}>} send - One request; its answer is the one of /api/participants/import-csv
 * @returns {Promise<{errors: Array, withoutRole: Array, alreadyHere: Array, summary: Object}>} One result for all, in the shape of a single answer
 */
export async function importInParts(people, send) {
  const errors = [];
  const withoutRole = [];
  const alreadyHere = [];
  const summary = { total: people.length, successful: 0, failed: 0, newParticipants: 0, existingParticipants: 0 };

  for (let start = 0; start < people.length; start += PEOPLE_PER_REQUEST) {
    try {
      const { data } = await send(people.slice(start, start + PEOPLE_PER_REQUEST));
      errors.push(...data.errors);
      withoutRole.push(...data.withoutRole);
      alreadyHere.push(...data.alreadyHere);
      for (const count of ['successful', 'failed', 'newParticipants', 'existingParticipants']) summary[count] += data.summary[count];
    } catch (error) {
      console.error('An import stopped:', error);
      const isRefused = error?.status >= 400 && error.status < 500;
      const reason = isRefused && (error.data?.message || error.data?.error);
      const where = `The import stopped after ${start} of ${people.length} people`;
      const whatToDo = reason || 'Some of the people after those can be saved too. Import the same file again: nobody is added twice.';
      errors.push({ email: where, error: whatToDo });
      summary.stopped = `${where}. ${whatToDo}`;
      break;
    }
  }

  return { errors, withoutRole, alreadyHere, summary };
}
