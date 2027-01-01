/**
 * Where an import puts its sessions: the project's working hours, and the next free place in them.
 *
 * The rules:
 *   - a course is never outside the working hours, at lunch, or at the time of a session that is there
 *   - only lunch and the end of the day interrupt it: it goes on after lunch, and with the next working day
 *   - no part of an interrupted course is shorter than SHORTEST_PART: it starts later, or stops a little earlier
 *   - where a session is in its way it starts after that one, or goes on after it on a later day
 *   - every minute of it is planned, or it gets no place at all
 *
 * All times here are on the project's clock (see projectClock.js), so they are read as UTC: 9:00 is 9:00 in the
 * project, whatever the server's own clock is.
 *
 * Every import ends: a place is looked for only up to MOST_DAYS_AHEAD, and all courses of one import
 * together take no more than MOST_DAYS_LOOKED_AT days.
 */

import { ValidationError } from '../errors/index.js';

export const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const USUAL_DAYS = DAY_NAMES.slice(1, 6);
const DAY = 24 * 60 * 60 * 1000;

// Two years after the project's start: longer than a training runs, and short enough that a length
// typed wrong doesn't fill the agenda for decades.
export const MOST_DAYS_AHEAD = 730;

// A course takes a day, and one more each time it is carried over. Two years have about 520 working
// days, so this is every day of them for about twenty courses.
export const MOST_DAYS_LOOKED_AT = 10000;

// In minutes: nobody starts a course for less, or comes back for less. A course that is shorter itself isn't interrupted.
export const SHORTEST_PART = 15;

// What the settings screen asks of a time as well
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** "09:30" in minutes after midnight, or else the time the settings start with. */
function readTime(text, usual) {
  const [, hour, minute] = TIME.exec(text ?? '') ?? [];
  return hour === undefined ? usual : Number(hour) * 60 + Number(minute);
}

/**
 * The working hours of a project, in minutes after midnight. What is missing in the settings is what
 * a project starts with, 9 to 5 from Monday to Friday; without a readable lunch there is none.
 * @param {{ startOfDayTime?: string, endOfDayTime?: string, lunchTime?: string|null, workingDays?: string[] }} settings
 */
export function readWorkingHours({ startOfDayTime, endOfDayTime, lunchTime, workingDays }) {
  const lunch = /(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/.exec(String(lunchTime ?? ''))?.slice(1).map(Number);
  return {
    start: readTime(startOfDayTime, 9 * 60),
    end: readTime(endOfDayTime, 17 * 60),
    lunch: lunch ? { start: lunch[0] * 60 + lunch[1], end: lunch[2] * 60 + lunch[3] } : null,
    workingDays: workingDays ?? USUAL_DAYS
  };
}

/**
 * The working hours, if sessions can be planned in them.
 * @throws {ValidationError} When there is no working day, the day or its lunch ends before it starts, or a
 *   time is something else, such as "5:00 PM"
 */
export function requireWorkingHours(settings) {
  if ([settings.startOfDayTime, settings.endOfDayTime].some((time) => time && !TIME.test(time))) {
    throw new ValidationError("The project's working day must start and end at times like 09:00");
  }
  const hours = readWorkingHours(settings);
  if (!DAY_NAMES.some((day) => hours.workingDays.includes(day))) {
    throw new ValidationError('The project needs at least one working day');
  }
  if (hours.end <= hours.start) {
    throw new ValidationError("The project's working day must end after it starts");
  }
  if (hours.lunch && hours.lunch.end < hours.lunch.start) {
    throw new ValidationError("The project's lunch can't end before it starts");
  }
  return hours;
}

/**
 * The same for an import, which plans from the project's start date on.
 * @throws {ValidationError} When there is no start date either
 */
export function requireImportHours(settings) {
  if (!settings.startDate) throw new ValidationError("Set the project's start date first");
  return requireWorkingHours(settings);
}

function atMinute(date, minute) {
  const moment = new Date(date);
  moment.setUTCHours(0, minute, 0, 0);
  return moment;
}

function daysLater(date, days) {
  const later = new Date(date);
  later.setUTCDate(later.getUTCDate() + days);
  return later;
}

/** This day, or the first working day after it. */
export function toWorkingDay(date, workingDays) {
  for (let days = 0; days < 7; days += 1) {
    const day = daysLater(date, days);
    if (workingDays.includes(DAY_NAMES[day.getUTCDay()])) return day;
  }
  return new Date(NaN); // no working day at all
}

/**
 * The places of one import. All times in it are in milliseconds.
 * @param {ReturnType<typeof readWorkingHours>} hours
 * @param {Date} firstDay - The project's start, on its clock
 */
export function createPlaces({ start: dayStart, end: dayEnd, lunch, workingDays }, firstDay) {
  const lastMoment = firstDay.getTime() + MOST_DAYS_AHEAD * DAY;
  // The working time of a day in minutes after midnight: before lunch, and after it
  const workingTimes = (lunch?.end > lunch?.start ? [[dayStart, Math.min(lunch.start, dayEnd)], [Math.max(lunch.end, dayStart), dayEnd]] : [[dayStart, dayEnd]])
    .filter(([opens, closes]) => closes > opens);
  const taken = []; // in their order, and apart from each other
  // Half the longest stretch when that is less, so that every day has room for a part
  const shortestPart = Math.min(SHORTEST_PART * 60000, Math.max(0, ...workingTimes.map(([opens, closes]) => closes - opens)) * 30000);
  const foundNone = new Map(); // a length, and the earliest start that found no place for it
  let daysLeft = MOST_DAYS_LOOKED_AT;

  /** This moment, or the next one that is working time. NaN when there is none. */
  function toWorkingTime(moment) {
    const today = toWorkingDay(atMinute(moment, 0), workingDays);
    for (const day of [today, toWorkingDay(daysLater(today, 1), workingDays)]) {
      for (const [opens, closes] of workingTimes) {
        if (moment < atMinute(day, closes)) return Math.max(moment, atMinute(day, opens));
      }
    }
    return NaN;
  }

  /** Keep the time of a session free of courses. It counts until work goes on, so that days that are full join into one. */
  function take(session) {
    if (!(session.end > session.start)) return;
    let start = session.start.getTime();
    let end = toWorkingTime(session.end.getTime());
    let first = taken.findIndex((time) => time.end >= start);
    if (first < 0) first = taken.length;
    let after = first;
    for (; taken[after]?.start <= end; after += 1) {
      start = Math.min(start, taken[after].start);
      end = Math.max(end, taken[after].end);
    }
    taken.splice(first, after - first, { start, end });
  }

  /** The working time of a day from this moment on, as much of it as a course needs. */
  function partsOfDay(moment, length) {
    const parts = [];
    let left = length;
    for (const [opens, closes] of workingTimes) {
      const start = Math.max(moment, atMinute(moment, opens));
      const free = atMinute(moment, closes) - start;
      const part = free >= left ? left : Math.min(free, left - shortestPart); // interrupted, it leaves enough for the next part
      if (part > 0 && (part === left || part >= shortestPart)) {
        parts.push({ start, end: start + part });
        left -= part;
      }
    }
    return parts;
  }

  /**
   * The next place for a course.
   * @param {Date} from - Not before this moment
   * @param {number} minutes - Its length
   * @returns {{start: Date, end: Date}[]|null} Its sessions, one for each stretch without a break, or null when it has no place
   */
  function find(from, minutes) {
    if (from >= foundNone.get(minutes)) return null;

    const sessions = [];
    let left = minutes * 60000;
    let moment = toWorkingTime(from.getTime());
    let next = 0; // the first taken time that isn't over yet
    while (left > 0) {
      if (!(moment < lastMoment) || daysLeft <= 0) { // also when there is no working time at all
        foundNone.set(minutes, from);
        return null;
      }
      const parts = partsOfDay(moment, left);
      while (taken[next]?.end <= moment) next += 1;
      let inTheWay = null;
      for (let i = next; !inTheWay && taken[i]?.start < parts.at(-1)?.end; i += 1) {
        if (parts.some((part) => part.start < taken[i].end && part.end > taken[i].start)) inTheWay = taken[i];
      }
      if (inTheWay) {
        moment = inTheWay.end;
      } else {
        daysLeft -= 1;
        sessions.push(...parts);
        for (const { start, end } of parts) left -= end - start;
        moment = toWorkingTime(atMinute(moment, workingTimes.at(-1)[1]).getTime());
      }
    }
    return sessions.map((session) => ({ start: new Date(session.start), end: new Date(session.end) }));
  }

  return { take, find };
}
