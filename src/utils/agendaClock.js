import { projectClock } from '../lib/projects/projectClock.js';

const clocks = new Map();

/** A day, such as "2027-01-04", as much later as there are days. Earlier with a number below zero. */
export function laterDay(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * What the agenda shows and takes, on the clock of one time zone: days as "2027-01-04", times as "09:00", and
 * the moments they are. Nothing here depends on the clock of the browser.
 * The same time zone gives the same clock, so it can be in a list of dependencies.
 * @param {string} timeZone - From projectZone
 */
export function agendaClock(timeZone) {
  if (!clocks.has(timeZone)) clocks.set(timeZone, makeClock(timeZone));
  return clocks.get(timeZone);
}

function makeClock(zone) {
  const clock = projectClock(zone);
  /** "2027-01-04T09:00:00.000Z" for 9:00 on this clock, or nothing for what isn't a date. */
  const read = (moment) => (Number.isNaN(new Date(moment ?? NaN).getTime()) ? '' : clock.at(moment).toISOString());

  return {
    timeZone: clock.timeZone,

    /** The day of a moment, or '' for what isn't a date. */
    dayOf: (moment) => read(moment).slice(0, 10),

    /** The time of a moment, or '' for what isn't a date. */
    timeOf: (moment) => read(moment).slice(11, 16),

    /** Both, as a field for a day and a time has them: "2027-01-04T09:00". Back again with momentOf(...typed.split('T')) */
    typedOf: (moment) => read(moment).slice(0, 16),

    /** The moment at which it is this time on this day. */
    momentOf: (day, time = '00:00') => clock.toMoment(new Date(`${day}T${time}Z`)),

    /** The project's first or last day, as somebody chose it, or null without one. */
    chosenDay: clock.chosenDay,

    /** The same time of the day, some days later. */
    daysLater(moment, days) {
      const shown = clock.at(moment);
      shown.setUTCDate(shown.getUTCDate() + days);
      return clock.toMoment(shown);
    },

    /** A moment in words, with the options of toLocaleString. */
    print: (moment, options, locale = 'en-US') => new Date(moment).toLocaleString(locale, { ...options, timeZone: clock.timeZone }),

    isSameDay: (one, other) => read(one).slice(0, 10) === read(other).slice(0, 10)
  };
}
