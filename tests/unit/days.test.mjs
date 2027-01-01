// Run with: node --test tests/unit/days.test.mjs
// A day is the same day on every clock, and a session belongs to the day it has in the project's time zone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { zonedTimeToUtc } from 'date-fns-tz';
import { dayKeyOf, dayToSave, readDay } from '../../src/utils/days.js';
import { countProjectDays } from '../../src/utils/projectDays.js';
import { agendaClock } from '../../src/utils/agendaClock.js';
import { projectClock } from '../../src/lib/projects/projectClock.js';
import { groupEventsByDay } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/eventsByDay.js';

const CLOCKS = ['America/Toronto', 'America/Vancouver', 'Europe/London', 'Europe/Paris', 'Pacific/Auckland'];
/** Every day of a year and around it: 31 December, and the days on which the clocks change, whenever that is */
const DAYS = Array.from({ length: 367 }, (_, index) => new Date(Date.UTC(2026, 11, 31 + index)).toISOString().slice(0, 10));

function onClock(zone, check) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
    check();
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}
const printed = (date) => date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).split('/').reverse().join('-');

for (const clock of CLOCKS) {
  test(`${clock}: a day is read, printed and written as that day`, () => onClock(clock, () => {
    for (const day of DAYS) {
      for (const sent of [day, `${day}T00:00:00.000Z`, `${day}T00:00:00Z`]) {
        assert.equal(printed(readDay(sent)), day, sent);
        assert.equal(dayKeyOf(readDay(sent)), day, sent);
      }
    }
  }));

  test(`${clock}: a moment stays that moment, and has its day on this clock`, () => onClock(clock, () => {
    for (const moment of ['2026-12-31T14:30:00.000Z', '2027-01-01T00:00:01.000Z', '2027-01-01T00:00:00.000-05:00']) {
      assert.equal(readDay(moment).getTime(), new Date(moment).getTime());
    }
    const now = new Date();
    assert.equal(readDay(now).getTime(), now.getTime());
    for (const day of DAYS) {
      const [year, month, date] = day.split('-').map(Number);
      for (const hour of [0, 9, 19, 23]) assert.equal(dayKeyOf(new Date(year, month - 1, date, hour, 30)), day, `${day} ${hour}:30`);
    }
  }));

  test(`${clock}: a session has its day in the project's time zone, whoever looks`, () => onClock(clock, () => {
    for (const project of CLOCKS) {
      for (const day of DAYS) {
        for (const time of ['00:30', '09:00', '19:30', '23:30']) {
          assert.equal(dayKeyOf(zonedTimeToUtc(`${day}T${time}:00`, project), project), day, `${project} ${day} ${time}`);
        }
      }
    }
  }));

  test(`${clock}: a project that is saved with days lasts those days`, () => onClock(clock, () => {
    const project = { project_settings: { startDate: '2026-12-31T00:00:00.000Z', endDate: '2027-01-02T00:00:00.000Z' } };
    for (const zone of CLOCKS) {
      assert.deepEqual(groupEventsByDay(project, [], agendaClock(zone)).map(({ key }) => key), ['2026-12-31', '2027-01-01', '2027-01-02']);
    }
    assert.equal(countProjectDays('2026-12-31', '2027-01-02T00:00:00.000Z'), 3);
  }));
}

// What the server makes of it, and sends again
const saved = (sent) => new Date(sent).toISOString();

for (const clock of CLOCKS) {
  test(`${clock}: a form that is saved without a change leaves the day as it was`, () => onClock(clock, () => {
    for (const day of DAYS) {
      const kept = [`${day}T00:00:00.000Z`, `${day}T14:07:31.250Z`, ...CLOCKS.map((other) => zonedTimeToUtc(`${day}T00:00:00`, other).toISOString())];
      for (const before of kept) {
        const after = saved(dayToSave(readDay(before), before));
        assert.equal(after, before);
        assert.equal(saved(dayToSave(readDay(after), after)), before);
      }
    }
  }));

  test(`${clock}: a day that is chosen is that day for everybody`, () => onClock(clock, () => {
    for (const day of DAYS) {
      const [year, month, date] = day.split('-').map(Number);
      // The calendar gives midnight, or keeps the time that the day before it had
      for (const time of [[0], [9], [23, 59]]) {
        const chosen = new Date(year, month - 1, date, ...time);
        for (const before of [undefined, null, '2025-06-15T00:00:00.000Z', '2025-06-14T22:00:00.000Z']) {
          const sent = dayToSave(chosen, before);
          assert.equal(sent, day);
        }
      }
      assert.equal(dayKeyOf(readDay(saved(day))), day);
    }
  }));
}

test('the server reads a day that was sent as that day, in a project anywhere', () => {
  for (const project of CLOCKS.map(projectClock)) {
    for (const day of DAYS) assert.equal(project.chosenDay(saved(day)), day);
  }
});

test('a field that is emptied sends nothing, and a date that does not exist is refused', () => {
  assert.equal(dayToSave(null, '2027-01-04T00:00:00.000Z'), null);
  assert.equal(dayToSave(undefined), null);
  assert.throws(() => dayToSave(new Date(NaN), '2027-01-04T00:00:00.000Z'), RangeError);
});

test('an evening session in Toronto is on that evening, and not on the next day', () => {
  assert.equal(dayKeyOf('2027-01-01T00:30:00.000Z', 'America/Toronto'), '2026-12-31');
  assert.equal(dayKeyOf('2026-12-31T20:00:00.000Z', 'Pacific/Auckland'), '2027-01-01');
});

test('an unknown time zone is UTC, as on the server, and what is no date has no day', () => {
  assert.equal(dayKeyOf('2027-01-01T00:30:00.000Z', 'Nowhere/Town'), '2027-01-01');
  for (const nothing of [undefined, '', 'soon', new Date(NaN)]) {
    assert.equal(dayKeyOf(nothing), '');
    assert.equal(dayKeyOf(nothing, 'Europe/Paris'), '');
    assert.ok(Number.isNaN(readDay(nothing).getTime()));
  }
});

// toISOString gives the day in London. In what the browser runs, a day comes from src/utils/days.js
const LONDON_DAY = /toISOString\(\)\)?\s*\??\.\s*(split\(\s*['"`]T|(slice|substring|substr)\(\s*0\s*,\s*10\s*\))/;
const LEFT_ALONE = [
  'src/pages/internal/system.js', // the day of a build
  'src/sections/apps/project-manager/Poject-page/Agenda-tab/shared/components/DailyFocus.js', // opened by nothing
  'src/utils/agendaClock.js' // counts days, and has no clock there
];

test('no screen takes the day in London', () => {
  const root = new URL('../../', import.meta.url);
  const found = readdirSync(new URL('src/', root), { recursive: true })
    .map((file) => `src/${file}`)
    .filter((file) => /\.jsx?$/.test(file) && !/^src\/(pages\/api|lib)\//.test(file))
    .filter((file) => LONDON_DAY.test(readFileSync(new URL(encodeURI(file), root), 'utf8')));
  assert.deepEqual(found.sort(), LEFT_ALONE);
});
