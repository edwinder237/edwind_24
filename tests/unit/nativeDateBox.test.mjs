// Run with: node --test tests/unit/nativeDateBox.test.mjs
// The browser's own date box, in place of a picker that can't be drawn (components/dates): the values it gives the
// screen are the ones the picker gives, with both date libraries of the app and in time zones on both sides of UTC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fromText, toText, whyNot } from '../../src/components/dates/nativeValues.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { AdapterDateFns } = require('@mui/x-date-pickers/AdapterDateFnsV2');
const { AdapterDayjs } = require('@mui/x-date-pickers/AdapterDayjs');
const ADAPTERS = { 'date-fns': () => new AdapterDateFns(), dayjs: () => new AdapterDayjs() };
const ZONES = ['America/Toronto', 'Asia/Kolkata', 'Pacific/Auckland'];

/** Runs `check` in each time zone, with each date library */
function everywhere(check) {
  const before = process.env.TZ;
  try {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      for (const [library, make] of Object.entries(ADAPTERS)) check(make(), `${library} in ${zone}`);
    }
  } finally {
    process.env.TZ = before;
  }
}

const jsOf = (adapter, value) => adapter.toJsDate(value);
const local = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];

test('a day typed in the box is that day at local midnight, the same as the picker gives', () => {
  everywhere((adapter, where) => {
    const value = fromText(adapter, '2027-03-14', { kind: 'date' });
    assert.deepEqual(local(jsOf(adapter, value)), [2027, 3, 14, 0, 0, 0], where);
    assert.equal(toText(adapter, value, 'date'), '2027-03-14', where);
  });
});

test('a new day keeps the time of day the value had, and a new time keeps its day', () => {
  everywhere((adapter, where) => {
    const before = adapter.date(new Date(2027, 0, 5, 9, 30, 15));
    assert.deepEqual(local(jsOf(adapter, fromText(adapter, '2027-01-20', { kind: 'date', previous: before }))), [2027, 1, 20, 9, 30, 15], where);
    assert.deepEqual(local(jsOf(adapter, fromText(adapter, '17:45', { kind: 'time', previous: before }))), [2027, 1, 5, 17, 45, 15], where);
    const now = new Date(2027, 5, 1, 12, 0, 0);
    assert.deepEqual(local(jsOf(adapter, fromText(adapter, '08:05', { kind: 'time', now }))), [2027, 6, 1, 8, 5, 0], `${where}, time without a value before`);
    assert.equal(toText(adapter, before, 'time'), '09:30', where);
    assert.equal(toText(adapter, before, 'datetime'), '2027-01-05T09:30', where);
    assert.deepEqual(local(jsOf(adapter, fromText(adapter, '2027-02-01T07:15', { kind: 'datetime', previous: before }))), [2027, 2, 1, 7, 15, 0], where);
  });
});

test('empty is null, half typed is an invalid date, as with the picker', () => {
  everywhere((adapter, where) => {
    assert.equal(fromText(adapter, '', { kind: 'date' }), null, where);
    assert.equal(toText(adapter, null, 'date'), '', where);
    const half = fromText(adapter, '', { kind: 'date', badInput: true });
    assert.equal(adapter.isValid(half), false, where);
    assert.equal(toText(adapter, half, 'date'), '', where);
    assert.equal(whyNot(adapter, half, { kind: 'date' }), 'invalidDate', where);
    assert.equal(adapter.isValid(fromText(adapter, '2027-1', { kind: 'date' })), false, `${where}, text the box can't hold`);
  });
});

test('the limits say why, as the picker does, and the box shows the same days as its own min and max', () => {
  everywhere((adapter, where) => {
    const minDate = adapter.date(new Date(2027, 0, 10, 15, 0));
    const maxDate = adapter.date(new Date(2027, 0, 20, 8, 0));
    const limits = { kind: 'date', minDate, maxDate };
    assert.equal(whyNot(adapter, fromText(adapter, '2027-01-09', { kind: 'date' }), limits), 'minDate', where);
    assert.equal(whyNot(adapter, fromText(adapter, '2027-01-10', { kind: 'date' }), limits), null, `${where}: the first day counts, whatever its hour`);
    assert.equal(whyNot(adapter, fromText(adapter, '2027-01-20', { kind: 'date' }), limits), null, where);
    assert.equal(whyNot(adapter, fromText(adapter, '2027-01-21', { kind: 'date' }), limits), 'maxDate', where);
    assert.equal(toText(adapter, minDate, 'date'), '2027-01-10', where);
    assert.equal(toText(adapter, maxDate, 'date'), '2027-01-20', where);
    const blocked = (value) => adapter.getDate(value) === 15;
    assert.equal(whyNot(adapter, fromText(adapter, '2027-01-15', { kind: 'date' }), { ...limits, shouldDisableDate: blocked }), 'shouldDisableDate', where);
  });
});

test('a month box (a card\'s end date) is the first of that month', () => {
  everywhere((adapter, where) => {
    const value = fromText(adapter, '2029-11', { kind: 'month' });
    assert.deepEqual(local(jsOf(adapter, value)).slice(0, 3), [2029, 11, 1], where);
    assert.equal(toText(adapter, value, 'month'), '2029-11', where);
  });
});

test('the app takes its date and time boxes from components/dates, not from MUI directly', () => {
  const direct = globSync('src/**/*.js', { cwd: ROOT })
    .filter((file) => !file.startsWith('src/components/dates/'))
    .filter((file) => /import\s*\{[^}]*\b(DatePicker|TimePicker|DateTimePicker|MobileDateTimePicker|DesktopDatePicker|MobileDatePicker)\b[^}]*\}\s*from\s*['"]@mui\/x-date-pickers/.test(readFileSync(ROOT + file, 'utf8')));
  assert.deepEqual(direct, [], "import { DatePicker } from 'components/dates/DatePicker': it falls back to the browser's own box");
});
