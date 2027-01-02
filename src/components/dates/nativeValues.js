// What the browser's own date, time and date-and-time boxes hold is text ("2027-01-05", "09:30", "2027-01-05T09:30");
// the app's pickers hold a value of the page's date library (a Date with date-fns, a dayjs with dayjs). These turn one
// into the other through the pickers' own adapter, so the fallback box (index.js) gives the screen what the picker
// would have given: the same day at the same local time, null when empty, an invalid date when half typed.

/** The browser's box for a kind of picker: 'date', 'month', 'time' or 'datetime' */
export const INPUT_TYPE = { date: 'date', month: 'month', time: 'time', datetime: 'datetime-local' };

const two = (number) => String(number).padStart(2, '0');

const parts = (date) => ({
  year: String(date.getFullYear()).padStart(4, '0'), month: two(date.getMonth() + 1), day: two(date.getDate()),
  hours: two(date.getHours()), minutes: two(date.getMinutes())
});

/** The text of a value for the browser's box; '' for none or an invalid one */
export function toText(adapter, value, kind) {
  if (value === null || value === undefined || !adapter.isValid(value)) return '';
  const { year, month, day, hours, minutes } = parts(adapter.toJsDate(value));
  if (kind === 'month') return `${year}-${month}`;
  if (kind === 'time') return `${hours}:${minutes}`;
  if (kind === 'datetime') return `${year}-${month}-${day}T${hours}:${minutes}`;
  return `${year}-${month}-${day}`;
}

/**
 * The value for what the browser's box holds.
 * - `badInput`: the box holds something it can't read (a half-typed date): an invalid date, as the picker gives.
 * - `previous`: the value before. What the box doesn't show is kept from it, as the picker keeps it: the time of
 *   day for a date, the day and the seconds for a time.
 * - `now`: for a time without a value before it, today (the picker's way too).
 */
export function fromText(adapter, text, { kind, badInput = false, previous = null, now = new Date() }) {
  if (badInput) return adapter.getInvalidDate();
  if (!text) return null;
  const before = previous !== null && previous !== undefined && adapter.isValid(previous) ? adapter.toJsDate(previous) : null;
  const numbers = (pattern) => (text.match(pattern) || []).slice(1).map(Number);
  const day = before ?? (kind === 'time' ? now : null);
  let [year, month, date] = day ? [day.getFullYear(), day.getMonth() + 1, day.getDate()] : [];
  let [hours, minutes] = before ? [before.getHours(), before.getMinutes()] : [0, 0];
  const [seconds, milliseconds] = before && kind !== 'datetime' ? [before.getSeconds(), before.getMilliseconds()] : [0, 0];
  if (kind === 'month') [year, month, date] = [...numbers(/^(\d{4,})-(\d{2})$/), 1];
  if (kind === 'date') [year, month, date] = numbers(/^(\d{4,})-(\d{2})-(\d{2})$/);
  if (kind === 'time') [hours, minutes] = numbers(/^(\d{2}):(\d{2})/);
  if (kind === 'datetime') [year, month, date, hours, minutes] = numbers(/^(\d{4,})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if ([year, month, date, hours, minutes].some((n) => n === undefined || Number.isNaN(n))) return adapter.getInvalidDate();
  // Years below 100 would be read as 19xx by Date: the year is set on its own
  const js = new Date(2000, month - 1, date, hours, minutes, seconds, milliseconds);
  js.setFullYear(year);
  return adapter.date(js);
}

/**
 * Why a value is not accepted, as the picker names it (null when it is): the reason goes to onError and
 * the box is marked as wrong, the same as the picker does.
 */
export function whyNot(adapter, value, { kind, minDate, maxDate, shouldDisableDate }) {
  if (value === null || value === undefined) return null;
  if (!adapter.isValid(value)) return 'invalidDate';
  if (kind !== 'time') {
    if (minDate && adapter.isValid(minDate) && adapter.isBeforeDay(value, minDate)) return 'minDate';
    if (maxDate && adapter.isValid(maxDate) && adapter.isAfterDay(value, maxDate)) return 'maxDate';
    if (shouldDisableDate && shouldDisableDate(value)) return 'shouldDisableDate';
  }
  return null;
}
