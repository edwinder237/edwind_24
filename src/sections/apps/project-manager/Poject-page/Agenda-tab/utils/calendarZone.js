import { createPlugin } from '@fullcalendar/core';
import { NamedTimeZoneImpl } from '@fullcalendar/core/internal';
import { projectClock } from '../../../../../../lib/projects/projectClock.js';

/** Tells the calendar what the clock shows in a time zone, by the same rules as the rest of the agenda. */
export class CalendarZone extends NamedTimeZoneImpl {
  constructor(timeZone) {
    super(timeZone);
    this.clock = projectClock(timeZone);
  }

  /** How many minutes the clock is ahead of UTC when it shows this: [year, month from 0, day, hour, ...] */
  offsetForArray(shown) {
    const time = Date.UTC(...shown);
    return (time - this.clock.toMoment(new Date(time))) / 60000;
  }

  timestampToArray(moment) {
    const shown = this.clock.at(moment);
    return [shown.getUTCFullYear(), shown.getUTCMonth(), shown.getUTCDate(), shown.getUTCHours(), shown.getUTCMinutes(), shown.getUTCSeconds(), shown.getUTCMilliseconds()];
  }
}

/** Without this among its plugins the calendar shows UTC whenever it gets a time zone. */
export default createPlugin({ name: 'calendar-zone', namedTimeZonedImpl: CalendarZone });
