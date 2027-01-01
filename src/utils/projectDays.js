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

/**
 * What to say when the dates of a project can't be saved as they stand in the form; null when they can.
 * A field can be emptied, hold a day that doesn't exist, or a year that is typed halfway: 0202 for 2027.
 * The server takes the years 2000 to 2099.
 */
export const projectDatesProblem = (startDate, endDate) => {
  if (!isValid(startDate) || !isValid(endDate)) return 'Please choose a start date and an end date.';
  const yearOf = (date) => String(date.getFullYear()).padStart(4, '0');
  const [name, date] = Object.entries({ start: startDate, end: endDate }).find(([, day]) => !/^20\d\d$/.test(yearOf(day))) ?? [];
  return name ? `Please check the year of the ${name} date: it says ${yearOf(date)}.` : null;
};

// How many days a project lasts: the calendar days from its first to its last, both counted.
// Null when a date is missing or the end is before the start: there is no real number then.
export const countProjectDays = (startDate, endDate, timezone) => {
  const [first, last] = [startDate, endDate].map((date) => readProjectDay(date, timezone));
  if (!first || !last) return null;
  const days = differenceInCalendarDays(last, first) + 1;
  return days >= 1 ? days : null;
};
