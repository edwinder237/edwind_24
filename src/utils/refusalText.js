/** What the server calls a failure of its own, a status of 500 or higher (lib/errors, lib/api/errorShape.js) */
const FAILURES = ['INTERNAL_ERROR', 'DATABASE_ERROR', 'BAD_GATEWAY', 'SERVICE_UNAVAILABLE'];

/** What it calls a refusal that is about the question (400, 405, 409, 429...) and not about who asks */
const ABOUT_THE_QUESTION = ['VALIDATION_ERROR', 'INVALID_SUB_ORGANIZATION', 'METHOD_NOT_ALLOWED', 'CONFLICT', 'RATE_LIMIT_EXCEEDED', 'REQUEST_REFUSED'];

/**
 * The server's answer when it refused (400 to 499), or something false for any other failure.
 * The app's axios (utils/axios.js) rejects with the answer itself, and with a text when there was none. So
 * error.response is never there. The data cache rejects with { status, data }.
 */
const refusalOf = (failure) => (typeof failure?.error === 'string' && typeof failure.code === 'string'
  ? !FAILURES.includes(failure.code) && failure
  : failure?.status >= 400 && failure.status < 500 && failure.data);

/**
 * What to tell the person when a request failed.
 *
 * A refusal comes with a sentence written for them, in `message` or `error`: that sentence is shown.
 * For anything else, a 500 or a lost connection, the caller's own general text stays.
 *
 * @param {*} failure - What the app's axios or an RTK Query change rejects with, or { status, data } of a fetch
 * @param {string} generalText - Shown when the server gave no reason of its own
 */
export const refusalText = (failure, generalText) => {
  const answer = refusalOf(failure);
  return answer?.message || answer?.error || generalText;
};

/**
 * The answer to a fetch. fetch itself is content with a refusal too: here anything but a yes is thrown, the way
 * refusalText reads it, so that the catch of the caller can say why.
 */
export const answerOf = async (response) => {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw { status: response.status, data };
  return data;
};

/** Whether the app's axios was told no because of who asks: 401, 403 or 404. Asking again doesn't help then */
export const isDenied = (failure) => Boolean(refusalOf(failure)) && !ABOUT_THE_QUESTION.includes(failure.code);
