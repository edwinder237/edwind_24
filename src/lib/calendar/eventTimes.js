/**
 * The start and the end of a session: it can't end before it starts.
 *
 * One that starts and ends at the same moment is accepted: the calendars send that for a session
 * they show without a length.
 */

import { ValidationError } from '../errors/index.js';

const MINUTE = 60 * 1000;

/**
 * @param {Date} start
 * @param {Date} end
 * @throws {ValidationError}
 */
export function requireOrder(start, end) {
  if (end < start) throw new ValidationError("A session can't end before it starts");
}

function readTime(value, name) {
  if (!value) return undefined;
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw new ValidationError(`The ${name} of the session can't be read`);
  return time;
}

/**
 * The times in a change of a session. Most changes send the times it has along, the form without the
 * seconds: only one that is another minute counts as a move. So a session that was saved the wrong way
 * round earlier can still be changed in everything else.
 * @param {{ start?: string, end?: string }} sent
 * @param {{ start: Date, end: Date }} stored
 * @returns {{ start?: Date, end?: Date }} What to save; undefined where nothing was sent
 * @throws {ValidationError} When the session is moved and would end before it starts
 */
export function readChangedTimes(sent, stored) {
  const start = readTime(sent.start, 'start');
  const end = readTime(sent.end, 'end');
  const isMoved = (time, before) => time !== undefined && Math.floor(time / MINUTE) !== Math.floor(before / MINUTE);
  if (isMoved(start, stored.start) || isMoved(end, stored.end)) requireOrder(start ?? stored.start, end ?? stored.end);
  return { start, end };
}
