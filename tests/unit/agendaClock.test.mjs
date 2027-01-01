// Run with: node --test tests/unit/agendaClock.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { agendaClock, laterDay } from '../../src/utils/agendaClock.js';
import { CalendarZone } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/calendarZone.js';

const PROJECTS = ['UTC', 'America/Toronto', 'America/Vancouver', 'America/St_Johns', 'Europe/London', 'Europe/Paris', 'Asia/Dubai', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Africa/Casablanca'];
const BROWSERS = ['UTC', 'America/Toronto', 'America/Vancouver', 'Europe/London', 'Asia/Dubai', 'Pacific/Auckland'];
// A winter day, a summer day, the last of the year, and days on which clocks are changed in 2027
const DAYS = ['2027-01-04', '2027-07-05', '2026-12-31', '2027-03-14', '2027-11-07', '2027-03-28', '2027-10-31', '2027-04-04', '2027-09-26'];

/** What Intl says the clock shows, without our helper */
const shownBy = (timeZone, moment) => moment.toLocaleString('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

const inBrowser = (zone, work) => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { work(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
};

for (const browser of BROWSERS) {
  test(`what is typed is read back, in every project zone, with the browser in ${browser}`, () => inBrowser(browser, () => {
    for (const zone of PROJECTS) {
      const clock = agendaClock(zone);
      for (const day of DAYS) {
        for (const time of ['00:00', '09:00', '13:30', '23:45']) {
          const moment = clock.momentOf(day, time);
          const where = `${day} ${time} in ${zone}`;
          assert.equal(shownBy(zone, moment), `${day} ${time}`, where);
          assert.equal(clock.dayOf(moment), day, where);
          assert.equal(clock.timeOf(moment.toISOString()), time, where);
          assert.equal(clock.dayOf(clock.daysLater(moment, 1)), laterDay(day, 1), where);
          assert.equal(clock.timeOf(clock.daysLater(moment, -1)), time, where);
        }
      }
    }
  }));
}

test('the calendar shows the same hours, and gives back the moment of an hour that is clicked', () => {
  for (const zone of PROJECTS) {
    const calendar = new CalendarZone(zone);
    const clock = agendaClock(zone);
    for (const day of DAYS) {
      const moment = clock.momentOf(day, '09:15');
      const [year, month, date] = day.split('-').map(Number);
      const shown = [year, month - 1, date, 9, 15, 0, 0];
      assert.deepEqual(calendar.timestampToArray(moment.getTime()), shown, `${day} in ${zone}`);
      assert.equal(Date.UTC(...shown) - calendar.offsetForArray(shown) * 60000, moment.getTime(), `${day} in ${zone}`);
    }
  }
});

test('a day is printed as itself', () => {
  const clock = agendaClock('Asia/Kolkata');
  assert.equal(clock.print(clock.momentOf('2027-01-04'), { weekday: 'long', month: 'long', day: 'numeric' }), 'Monday, January 4');
  assert.equal(clock.isSameDay(clock.momentOf('2027-01-04'), clock.momentOf('2027-01-04', '23:59')), true);
  assert.equal(clock.isSameDay(clock.momentOf('2027-01-04'), clock.momentOf('2027-01-05')), false);
});

test('what is not a date gives nothing, and no failure', () => {
  const clock = agendaClock('America/Toronto');
  for (const value of [undefined, null, '', 'soon', new Date(NaN)]) assert.deepEqual([clock.dayOf(value), clock.timeOf(value)], ['', '']);
});

test('the same zone is the same clock', () => assert.equal(agendaClock('Asia/Dubai'), agendaClock('Asia/Dubai')));
