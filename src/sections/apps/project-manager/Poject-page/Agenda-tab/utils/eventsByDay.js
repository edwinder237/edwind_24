import { laterDay } from '../../../../../../utils/agendaClock.js';

/** Every day from the first to the last, both included. */
function daysBetween(first, last) {
  const days = [];
  for (let day = first; day <= last; day = laterDay(day, 1)) days.push(day);
  return days;
}

/** The days of the project: from its settings, or else from the project itself. Without an end, its duration decides. */
function daysOfProject(project, clock) {
  const isReal = (date) => new Date(date ?? NaN).getFullYear() >= 2000; // 1970 stands for no date
  const settings = project?.project_settings;
  const { startDate, endDate } = isReal(settings?.startDate) ? settings : project ?? {};
  if (!isReal(startDate)) return [];
  const first = clock.chosenDay(startDate);
  return daysBetween(first, isReal(endDate) ? clock.chosenDay(endDate) : laterDay(first, (project.duration || 5) - 1));
}

/**
 * The agenda's days: one entry per calendar day of the project, with its events.
 * Days without events count too, so a day keeps the same number everywhere it is used.
 * When an event is outside the project's days, the days are those from the first event to the last.
 * @param {object} clock - From useAgendaClock: it decides to which day an event belongs, and which day is today
 * @returns {{ key: string, date: Date, events: object[], dayNumber: number, isToday: boolean, isPast: boolean }[]}
 *   key is the day, such as "2027-01-04", and date the moment at which it begins
 */
export const groupEventsByDay = (project, events, clock) => {
  const today = clock.dayOf(new Date());
  const grouped = {};
  [...events].sort((a, b) => new Date(a.start) - new Date(b.start)).forEach((event) => {
    const day = clock.dayOf(event.start);
    if (day) (grouped[day] ??= []).push(event);
  });
  const eventDays = Object.keys(grouped).sort();

  let days = daysOfProject(project, clock);
  if (eventDays.some((day) => !days.includes(day))) days = daysBetween(eventDays[0], eventDays.at(-1));
  if (days.length === 0) days = daysBetween(today, laterDay(today, (project?.duration || 5) - 1));

  return days.map((day, index) => ({
    key: day,
    date: clock.momentOf(day),
    events: grouped[day] ?? [],
    dayNumber: index + 1,
    isToday: day === today,
    isPast: day < today
  }));
};
