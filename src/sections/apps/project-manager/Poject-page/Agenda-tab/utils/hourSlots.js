/** "9:00 AM" for 9 */
const nameOfHour = (hour) => `${hour % 12 || 12}:00 ${hour >= 12 ? 'PM' : 'AM'}`;

/**
 * The hours of one day in the detailed timeline. Every event is under the hour in which it begins: also the second
 * one of an hour, one that begins while another still goes on, and one outside the hours that are asked for.
 * An hour without an event is there to be dropped on: only from firstHour to lastHour, and not while an event goes on.
 * @param {object[]} events - The events that begin on this day, in their order
 * @param {object} clock - From useAgendaClock
 * @returns {{ hour: number, time: string, events: object[] }[]}
 */
export const hourSlots = (events, { firstHour, lastHour }, clock) => {
  const startHourOf = (event) => parseInt(clock.timeOf(event.start), 10);
  const taken = new Set();
  events.forEach((event) => {
    const [endHour, endMinutes] = clock.timeOf(event.end).split(':').map(Number);
    const end = clock.dayOf(event.end) > clock.dayOf(event.start) ? 24 : endHour + endMinutes / 60;
    for (let hour = startHourOf(event) + 1; hour < end; hour += 1) taken.add(hour);
  });
  return Array.from({ length: 24 }, (_, hour) => ({
    hour,
    time: nameOfHour(hour),
    events: events.filter((event) => startHourOf(event) === hour)
  })).filter(({ hour, events: here }) => here.length > 0 || (hour >= firstHour && hour <= lastHour && !taken.has(hour)));
};
