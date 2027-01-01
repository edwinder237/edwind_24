import { differenceInCalendarDays } from 'date-fns';
import { readDay } from './days.js';

// How many days a project lasts: the calendar days from its first to its last,
// both counted, whatever time of day the dates were saved with.
// Null when a date is missing or the end is before the start: there is no real number then.
export const countProjectDays = (startDate, endDate) => {
  if (!startDate || !endDate) return null;
  const days = differenceInCalendarDays(readDay(endDate), readDay(startDate)) + 1;
  return days >= 1 ? days : null;
};
