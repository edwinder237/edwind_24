import { NEW_PROJECT_SETTINGS } from '../constants.js';
import { safeTimeZone } from '../email/safeHtml.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Whether somebody chose this time zone for a project: not the one every project begins with, and not one that can't be read. */
export const isChosenZone = (timezone) => safeTimeZone(timezone, NEW_PROJECT_SETTINGS.timezone) !== NEW_PROJECT_SETTINGS.timezone;

/**
 * The clock of a project. The agenda shows the sessions in the project's time zone, so the hours and days of
 * a project are counted in that zone as well, never on the clock of the server.
 *
 * What this clock shows is a Date as well, one to be read and changed with getUTCHours, setUTCDate and so on:
 * 9:00 on it is 9:00 in the project. It is for counting only. What is saved is the moment that toMoment gives.
 *
 * @param {string} [timezone] - From the project's settings. Without a readable one it is UTC, as in the agenda
 */
export function projectClock(timezone) {
  const timeZone = safeTimeZone(timezone);
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
  });

  /** How far this clock is ahead of UTC at a moment. Both in milliseconds. */
  function ahead(moment) {
    const { year, month, day, hour, minute, second } = Object.fromEntries(format.formatToParts(moment).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(moment / 1000) * 1000;
  }

  /** What the clock shows at a moment. */
  function at(date) {
    const moment = new Date(date).getTime();
    return new Date(moment + ahead(moment));
  }

  /** The day of a moment, such as "2027-01-04", or null without one. */
  const dayOf = (date) => (date ? at(date).toISOString().slice(0, 10) : null);

  return {
    timeZone,
    at,
    dayOf,

    /**
     * The day that somebody chose as the first or the last of the project, such as "2027-01-04", or null without one.
     *
     * It is kept as a moment. On a quarter of an hour exactly, that is a midnight: in the project's zone, or else in
     * the one of the browser in which the day was chosen. At 10:00 UTC or before, it is midnight in a zone west of UTC
     * (Hawaii is the last), where it is the same day as in UTC. Later, it is one east of it, where it is the next day.
     * Any other moment has the time at which the day was chosen: then it is the day that it has in the project.
     */
    chosenDay(date) {
      if (!date) return null;
      const moment = new Date(date).getTime();
      const time = moment % DAY;
      if (time % (HOUR / 4) !== 0 || at(moment) % DAY === 0) return dayOf(moment);
      return new Date(time <= 10 * HOUR ? moment : moment + DAY).toISOString().slice(0, 10);
    },

    /**
     * The moment at which the clock shows this. In the night the clocks are changed there can be two, then it
     * is the first, or none, then it is as much later as the clocks were put forward.
     */
    toMoment(shown) {
      const [before, after] = [-DAY, DAY].map((near) => shown.getTime() - ahead(shown.getTime() + near));
      const isRight = (moment) => moment + ahead(moment) === shown.getTime();
      return new Date(!isRight(before) && isRight(after) ? after : before);
    }
  };
}
