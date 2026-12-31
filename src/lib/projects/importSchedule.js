/**
 * Where an import puts its sessions: the project's working hours, and the next free place in them.
 *
 * The rules, on every day that is looked at:
 *   - a session starts after the sessions that are already there, and never outside the working hours
 *   - a course that would run into lunch, taken at its whole length, starts after lunch
 *   - what doesn't fit into the day goes on with the next working day
 *
 * Every import ends: a place is looked for only up to MOST_DAYS_AHEAD, and all courses of one import
 * together look at no more than MOST_DAYS_LOOKED_AT days.
 */

import { ValidationError } from '../errors/index.js';

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const USUAL_DAYS = DAY_NAMES.slice(1, 6);
const DAY = 24 * 60 * 60 * 1000;

// Two years after the project's start: longer than a training runs, and short enough that a length
// typed wrong doesn't fill the agenda for decades.
export const MOST_DAYS_AHEAD = 730;

// A course takes at least one look, and one more for each day it is carried over or finds full. Two
// years have about 520 working days, so this is every day of them for about twenty courses.
export const MOST_DAYS_LOOKED_AT = 10000;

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

const minuteOfDay = (date) => date.getHours() * 60 + date.getMinutes();

function atMinute(date, minute) {
  const moment = new Date(date);
  moment.setHours(0, minute, 0, 0);
  return moment;
}

function daysLater(date, days) {
  const later = new Date(date);
  later.setDate(later.getDate() + days);
  return later;
}

/** This day, or the first working day after it. */
export function toWorkingDay(date, workingDays) {
  for (let days = 0; days < 7; days += 1) {
    const day = daysLater(date, days);
    if (workingDays.includes(DAY_NAMES[day.getDay()])) return day;
  }
  return new Date(NaN); // no working day at all
}

/** The same moment, or the next one in the working hours. */
function toWorkingHours(date, hours) {
  if (minuteOfDay(date) < hours.start) return atMinute(date, hours.start);
  if (minuteOfDay(date) >= hours.end) return toWorkingDay(atMinute(daysLater(date, 1), hours.start), hours.workingDays);
  return date;
}

/**
 * The places of one import.
 * @param {ReturnType<typeof readWorkingHours>} hours
 * @param {Date} firstDay - The project's start
 * @returns {{ find: (from: Date, minutes: number, busy: {start: Date, end: Date}[]) => {start: Date, end: Date}[]|null }}
 */
export function createPlaces(hours, firstDay) {
  const { lunch } = hours;
  const lastMoment = firstDay.getTime() + MOST_DAYS_AHEAD * DAY;
  const foundNone = new Map(); // a length, and the earliest start that found no place for it
  let looksLeft = MOST_DAYS_LOOKED_AT;

  /** Where a course of this length can start on this day, and how many minutes it gets there. */
  function lookAt(moment, minutes, busy) {
    let start = toWorkingHours(toWorkingDay(moment, hours.workingDays), hours);
    for (const session of busy) {
      if (start < session.end && start.getTime() + minutes * 60000 > session.start.getTime()) {
        start = toWorkingHours(new Date(session.end), hours);
      }
    }

    let end = atMinute(start, hours.end);
    if (lunch) {
      const lunchStart = atMinute(start, lunch.start);
      const lunchEnd = atMinute(start, lunch.end);
      if (hours.end <= lunch.end && minutes > lunch.start - hours.start) {
        // No time after lunch, and longer than the time before it: a part of it each day before lunch
        end = new Date(Math.min(end, lunchStart));
      } else if (start < lunchEnd && start.getTime() + minutes * 60000 > lunchStart.getTime()) {
        start = lunchEnd;
      }
    }
    return { start, free: Math.max(0, (end - start) / 60000) };
  }

  /**
   * @param {Date} from - Not before this moment
   * @param {number} minutes - The length of the course
   * @param {{start: Date, end: Date}[]} busy - The sessions it has to go around
   * @returns {{start: Date, end: Date}[]|null} One session per day it needs, all or none: null when it has no place
   */
  function find(from, minutes, busy) {
    if (from >= foundNone.get(minutes)) return null;

    const sessions = [];
    let left = minutes;
    for (let moment = from; left > 0;) {
      const { start, free } = looksLeft > 0 ? lookAt(moment, minutes, busy) : {};
      looksLeft -= 1;
      if (!(start < lastMoment)) { // also when there is no such day
        foundNone.set(minutes, from);
        return null;
      }
      const today = Math.min(left, free);
      if (today > 0) sessions.push({ start, end: new Date(start.getTime() + today * 60000) });
      left -= today;
      moment = atMinute(toWorkingDay(daysLater(start, 1), hours.workingDays), hours.start);
    }
    return sessions;
  }

  return { find };
}
