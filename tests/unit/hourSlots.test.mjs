// Run with: node --test tests/unit/hourSlots.test.mjs
// The detailed timeline of a day shows every event of it, whatever the others are doing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hourSlots } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/hourSlots.js';
import { agendaClock, laterDay } from '../../src/utils/agendaClock.js';

for (const zone of ['UTC', 'America/Toronto', 'America/Halifax', 'Asia/Kolkata']) {
  const clock = agendaClock(zone);
  const DAY = '2027-01-05';
  const at = (time, day = DAY) => clock.momentOf(day, time).toISOString();
  const event = (id, from, to, lastDay) => ({ id, start: at(from), end: at(to, lastDay) });
  /** "9" for an empty hour, "9:a,b" for one with events */
  const drawn = (events, hours = { firstHour: 9, lastHour: 12 }) =>
    hourSlots(events, hours, clock).map(({ hour, events: here }) => (here.length ? `${hour}:${here.map(({ id }) => id)}` : `${hour}`)).join(' ');

  test(`${zone}: an event is under the hour in which it begins, and the hours it goes on for aren't empty ones`, () => {
    assert.equal(drawn([event('a', '09:00', '11:00')]), '9:a 11 12');
    assert.equal(drawn([event('a', '09:30', '11:15')]), '9:a 12');
  });

  test(`${zone}: one that begins while another goes on is there too`, () => {
    assert.equal(drawn([event('a', '09:00', '10:30'), event('b', '10:30', '12:00')]), '9:a 10:b 12');
    assert.equal(drawn([event('a', '09:00', '13:00'), event('b', '11:00', '12:00')]), '9:a 11:b');
  });

  test(`${zone}: two in the same hour are both under it, in their order`, () => {
    assert.equal(drawn([event('a', '10:00', '10:30'), event('b', '10:30', '11:00'), event('c', '10:45', '11:00')]), '9 10:a,b,c 11 12');
  });

  test(`${zone}: one outside the project's hours is there, without the empty hours on the way to it`, () => {
    assert.equal(drawn([event('a', '00:15', '01:00'), event('b', '06:00', '07:00'), event('c', '20:00', '21:00')]), '0:a 6:b 9 10 11 12 20:c');
  });

  test(`${zone}: one that ends on the next day goes on until midnight`, () => {
    assert.equal(drawn([event('a', '11:00', '02:00', laterDay(DAY, 1))]), '9 10 11:a');
  });

  test(`${zone}: the hours have their usual names`, () => {
    const names = hourSlots([], { firstHour: 0, lastHour: 23 }, clock).map(({ time }) => time);
    assert.deepEqual([names[0], names[9], names[12], names[17]], ['12:00 AM', '9:00 AM', '12:00 PM', '5:00 PM']);
  });
}
