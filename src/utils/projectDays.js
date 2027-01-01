import { differenceInCalendarDays, isValid } from 'date-fns';
import { agendaClock } from './agendaClock.js';
import { readDay } from './days.js';
import { projectZone } from './projectZone.js';

/**
 * The first or the last day of a project, as the start of that day on this clock: for a date field and to print it.
 * It is the same day for whoever looks, also when it is saved as a moment, as it was before. Null without one.
 *
 * @param {string} saved - As the project has it
 * @param {string} [timezone] - From the project's settings
 */
export const readProjectDay = (saved, timezone) => {
  if (!saved || !isValid(new Date(saved))) return null;
  return readDay(agendaClock(projectZone(timezone).timeZone).chosenDay(saved));
};

// How many days a project lasts: the calendar days from its first to its last, both counted.
// Null when a date is missing or the end is before the start: there is no real number then.
export const countProjectDays = (startDate, endDate, timezone) => {
  const [first, last] = [startDate, endDate].map((date) => readProjectDay(date, timezone));
  if (!first || !last) return null;
  const days = differenceInCalendarDays(last, first) + 1;
  return days >= 1 ? days : null;
};
