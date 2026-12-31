/**
 * What a route needs from a request. When it isn't there the answer is a 400 with a sentence that says
 * what is missing, before the route does anything.
 */
import { toId } from '../calendar/eventLinks.js';
import { ValidationError } from '../errors/index.js';

/**
 * A list, whatever is in it.
 * @param {unknown} value
 * @param {string} what - Its name in the sentence, for example 'The list of projects'
 */
export function requireList(value, what) {
  if (!Array.isArray(value)) throw new ValidationError(`${what} is missing`);
  return value;
}

/** The same, for a route that reads what is in it: every one is a record, not a loose text or number. */
export function requireRecords(value, what) {
  if (requireList(value, what).some((one) => one === null || typeof one !== 'object')) {
    throw new ValidationError(`${what} can't be read`);
  }
  return value;
}

/**
 * The number of a record, as a number or written in digits.
 * @param {unknown} value
 * @param {string} what - For example 'The participant\'s number'
 */
export function requireId(value, what) {
  const id = toId(value);
  if (id === null) throw new ValidationError(`${what} is missing, or isn't a number`);
  return id;
}
