// Run with: node --test tests/unit/projectDays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { countProjectDays, projectDatesProblem, readProjectDay } from '../../src/utils/projectDays.js';
import { dayOf } from '../../src/lib/api/requestFields.js';
import { dayToSave } from '../../src/utils/days.js';

const at = (month, day, ...time) => new Date(2026, month - 1, day, ...time).toISOString();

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

test('the first and the last day both count', () => {
  assert.equal(countProjectDays(at(1, 5), at(1, 9)), 5);
  assert.equal(countProjectDays(at(1, 5), at(1, 5)), 1);
  assert.equal(countProjectDays(at(1, 1), at(1, 30)), 30);
});

test('the time of day the dates were saved with does not matter', () => {
  assert.equal(countProjectDays(at(1, 5, 9, 7, 31), at(1, 9, 9, 7, 32)), 5);
  assert.equal(countProjectDays(at(1, 5, 9, 7, 31), at(1, 5, 17, 52, 8)), 1);
  assert.equal(countProjectDays(at(1, 5, 17, 52, 8), at(1, 9, 9, 7, 31)), 5);
});

test('a change of the clocks in between does not matter', () => {
  onClock('America/Toronto', () => {
    assert.equal(countProjectDays(at(10, 15), at(11, 15)), 32);
    assert.equal(countProjectDays(at(3, 1), at(3, 31)), 31);
  });
});

test('a day of the project is the same day for whoever looks, in every form it can be saved in', () => {
  const SAVED = [
    '2027-01-04', '2027-01-04T00:00:00.000Z', // the day
    '2027-01-04T05:00:00.000Z', '2027-01-03T23:00:00.000Z', '2027-01-03T11:00:00.000Z', // midnight in Toronto, Paris and Auckland
    '2027-01-04T15:07:31.250Z' // ten past ten in Toronto, where the project is: when somebody chose that day
  ];
  for (const browser of ['America/Toronto', 'America/Vancouver', 'Europe/Paris', 'Pacific/Auckland']) {
    onClock(browser, () => {
      for (const saved of SAVED) assert.equal(readProjectDay(saved, 'America/Toronto').getTime(), new Date(2027, 0, 4).getTime(), `${saved} in ${browser}`);
    });
  }
  for (const nothing of [null, undefined, '', 'soon']) assert.equal(readProjectDay(nothing, 'America/Toronto'), null);
});

test('without both dates, or with the end before the start, there is no number', () => {
  for (const missing of [null, undefined, '']) {
    assert.equal(countProjectDays(missing, at(1, 9)), null);
    assert.equal(countProjectDays(at(1, 5), missing), null);
    assert.equal(countProjectDays(missing, missing), null);
  }
  assert.equal(countProjectDays(at(1, 9), at(1, 5)), null);
  assert.equal(countProjectDays('not a date', at(1, 5)), null);
});

test('a date that is missing, or has a year typed halfway, is named before the form is sent', () => {
  const inYear = (year) => { const day = new Date(2027, 0, 4); day.setFullYear(year); return day; };
  const good = inYear(2027);
  assert.equal(projectDatesProblem(good, good), null);
  for (const missing of [null, undefined, new Date(NaN)]) {
    assert.equal(projectDatesProblem(missing, good), 'Please choose a start date and an end date.');
    assert.equal(projectDatesProblem(good, missing), 'Please choose a start date and an end date.');
  }
  assert.equal(projectDatesProblem(inYear(202), good), 'Please check the year of the start date: it says 0202.');
  assert.equal(projectDatesProblem(good, inYear(2)), 'Please check the year of the end date: it says 0002.');
  // The form and the server agree on every year
  for (const year of [2, 20, 202, 1999, 2000, 2026, 2099, 2100, 20270]) {
    assert.equal(projectDatesProblem(good, inYear(year)) === null, dayOf(dayToSave(inYear(year))) !== null, String(year));
  }
});
