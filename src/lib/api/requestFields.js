/**
 * What a route needs from a request. When it isn't there the answer is a 400 with a sentence that says
 * what is missing, before the route does anything.
 */
import { toId } from '../calendar/eventLinks.js';
import { safeTimeZone } from '../email/safeHtml.js';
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

/** The largest number that the database keeps for a record. It can't even look for a larger one */
export const LARGEST = 2 ** 31 - 1;

/**
 * The number of a record, as a number or written in digits.
 * @param {unknown} value
 * @param {string} what - For example 'The participant\'s number'
 */
export function requireId(value, what) {
  const id = toId(value);
  if (id === null || id > LARGEST) throw new ValidationError(`${what} is missing, or isn't a number`);
  return id;
}

/** An amount that may be left out, for example a capacity: null without one. */
export function readAmount(value, what) {
  if (value === undefined || value === null || value === '') return null;
  const amount = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  if (!(Math.abs(amount) <= LARGEST)) throw new ValidationError(`${what} isn't a number`);
  return amount;
}

const DAY = /^(\d\d\d\d-\d\d-\d\d)(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d))?$/;

/**
 * A day (2026-12-31) or a moment with its time zone (2026-12-31T10:00:00.000Z), of a day that exists, or null.
 * @param {unknown} value
 * @param {{ anyYear?: boolean }} [options] - Also outside 2000 to 2099. Not the year 0, which the database doesn't know
 * @returns {Date|null}
 */
export function dayOf(value, { anyYear = false } = {}) {
  const [text, day] = DAY.exec(typeof value === 'string' ? value : '') ?? [];
  if (!day || !day.startsWith(anyYear ? '' : '20') || day.startsWith('0000')) return null;
  const midnight = new Date(day);
  // 30 February would become 2 March
  if (Number.isNaN(new Date(text).getTime()) || midnight.toISOString().slice(0, 10) !== day) return null;
  return new Date(text);
}

/**
 * The same, for a route that needs one.
 * @param {unknown} value
 * @param {string} what - For example 'The day'
 */
export function requireDate(value, what) {
  const day = dayOf(value);
  if (day === null) throw new ValidationError(`${what} is missing, or can't be read`);
  return day;
}

/** The name of a time zone (America/Toronto) that may be left out: null without one. */
export function readTimeZone(value, what) {
  if (value === undefined || value === null || value === '') return null;
  const timeZone = safeTimeZone(value, null);
  // "+05:00" is one for the server, but not for every browser and calendar
  if (!/^[a-z]/i.test(timeZone ?? '')) throw new ValidationError(`${what} can't be read`);
  return timeZone;
}
