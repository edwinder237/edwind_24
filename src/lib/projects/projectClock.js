import { safeTimeZone } from '../email/safeHtml.js';

const DAY = 24 * 60 * 60 * 1000;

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

  return {
    timeZone,

    /** What the clock shows at a moment. */
    at(date) {
      const moment = new Date(date).getTime();
      return new Date(moment + ahead(moment));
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
