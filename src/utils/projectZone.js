import { safeTimeZone } from '../lib/email/safeHtml.js';

const ALWAYS_UTC = /^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu)$/;

/** The time zone of this browser, UTC when it doesn't say. */
export const browserTimeZone = () => safeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

/**
 * In which time zone a project is shown and planned.
 *
 * A project starts with UTC, so UTC most likely means that nobody chose a time zone: people typed and read
 * the hours of their own clock. Then it is the browser's zone, and isMissing says that it has to be asked for.
 *
 * @param {string} [saved] - From the project's settings
 * @param {string} [own] - The browser's
 * @returns {{ timeZone: string, isMissing: boolean }}
 */
export function projectZone(saved, own = browserTimeZone()) {
  const timeZone = safeTimeZone(saved);
  const isMissing = timeZone === 'UTC' && !ALWAYS_UTC.test(own);
  return { timeZone: isMissing ? own : timeZone, isMissing };
}

/** "Toronto" for America/Toronto, "UTC" for UTC. */
export const placeName = (timeZone) => (ALWAYS_UTC.test(timeZone) ? 'UTC' : timeZone.split('/').at(-1).replaceAll('_', ' '));

/** "Toronto time" for America/Toronto, "UTC" for UTC. */
export const clockName = (timeZone) => (ALWAYS_UTC.test(timeZone) ? 'UTC' : `${placeName(timeZone)} time`);
