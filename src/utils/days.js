import { format, isValid } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { safeTimeZone } from '../lib/email/safeHtml.js';

/**
 * Days and moments.
 *
 * A DAY has no time: "2027-01-01" is the same day for everybody. JavaScript reads it as midnight in
 * London, which is still the evening before in Toronto. A day from the database arrives as that
 * midnight ("2027-01-01T00:00:00.000Z"), so this form is a day too.
 *
 * A MOMENT, such as the start of a session, falls on a day only once it is said on which clock.
 *
 * Screens read a day with readDay and take the day of a moment with dayKeyOf: never with
 * toISOString, which gives the day in London. Forms send a day with dayToSave.
 */
const DAY = /^(\d{4})-(\d\d)-(\d\d)(T00:00:00(\.0+)?Z)?$/;

/**
 * The start of a day on this clock; something with a time of its own is read as that moment.
 * Only for what holds a day. A session can start at midnight in London, and that is a moment.
 */
export const readDay = (value) => {
  const [, year, month, day] = DAY.exec(value) ?? [];
  return year ? new Date(Number(year), Number(month) - 1, Number(day)) : new Date(value);
};

/**
 * The day of a moment, as "2027-01-01"; empty when the moment can't be read.
 *
 * @param {Date|string|number} moment
 * @param {string} [timeZone] - On the clock of this time zone, a project's for example (UTC when it is
 *   unknown, as on the server). Without it, on the clock of who looks
 */
export const dayKeyOf = (moment, timeZone) => {
  const date = new Date(moment);
  if (!isValid(date)) return '';
  return timeZone ? formatInTimeZone(date, safeTimeZone(timeZone), 'yyyy-MM-dd') : format(date, 'yyyy-MM-dd');
};

/**
 * What a form sends for a day: the day itself, such as "2027-01-04", and not a moment on this clock.
 * A day that nobody changed goes back exactly as it was saved, also when that is a moment, so that saving
 * a form never moves a day. Null without a day.
 *
 * @param {Date|null} chosen - What the form holds. It began with read(saved)
 * @param {string} [saved] - What the form was filled in with
 * @param {(saved: string) => Date|null} [read] - readProjectDay for the days of a project
 * @throws {RangeError} For a date that doesn't exist, as somebody can type one
 */
export const dayToSave = (chosen, saved, read = readDay) => {
  if (!chosen) return null;
  const day = dayKeyOf(chosen);
  if (!day) throw new RangeError("This date doesn't exist. Please choose another one.");
  return saved && dayKeyOf(read(saved)) === day ? saved : day;
};
