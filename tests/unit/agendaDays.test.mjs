// Run with: node --test tests/unit/agendaDays.test.mjs
// The days of the agenda's list, counted on the project's clock, whoever looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupEventsByDay } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/eventsByDay.js';
import { agendaClock, laterDay } from '../../src/utils/agendaClock.js';

const ZONES = ['UTC', 'America/Toronto', 'America/Vancouver', 'Europe/Paris', 'Asia/Kolkata', 'Pacific/Auckland'];

for (const zone of ZONES) {
  const clock = agendaClock(zone);
  const day = (offset) => laterDay(clock.dayOf(new Date()), offset);
  const event = (id, offset, time = '09:00') => ({ id, start: clock.momentOf(day(offset), time).toISOString() });
  const group = (project, events) => groupEventsByDay(project, events, clock);
  // The first and the last day as they can be saved: the day itself, or the midnight of the browser it was chosen in
  const FORMS = { 'a day': (offset) => `${day(offset)}T00:00:00.000Z`, 'a midnight': (offset) => clock.momentOf(day(offset)).toISOString() };

  for (const [form, saved] of Object.entries(FORMS)) {
    const project = (from, to) => ({ project_settings: { startDate: saved(from), endDate: saved(to) } });
    const name = (what) => `${zone}, dates saved as ${form}: ${what}`;

    test(name('a day without events keeps its number'), () => {
      // Two days ago has an event, yesterday has none, today has one
      const days = group(project(-2, 2), [event(1, -2), event(2, 0)]);
      assert.deepEqual(days.map(({ dayNumber }) => dayNumber), [1, 2, 3, 4, 5]);
      assert.deepEqual(days.map(({ key }) => key), [-2, -1, 0, 1, 2].map(day));
      assert.deepEqual(days.map(({ events }) => events.length), [1, 0, 1, 0, 0]);
      assert.equal(days.find(({ isToday }) => isToday).dayNumber, 3);
    });

    test(name('days before the first event count'), () => {
      const days = group(project(-3, 1), [event(1, 0)]);
      assert.equal(days.find(({ isToday }) => isToday).dayNumber, 4);
    });

    test(name('a project that is not running today has no today'), () => {
      assert.equal(group(project(3, 5), [event(1, 3)]).some(({ isToday }) => isToday), false);
      assert.equal(group(project(-5, -3), [event(1, -4)]).some(({ isToday }) => isToday), false);
    });

    test(name('events outside the project dates set the days instead'), () => {
      const days = group(project(-2, 0), [event(1, -1), event(2, 2)]);
      assert.equal(days.length, 4);
      assert.equal(days.find(({ isToday }) => isToday).dayNumber, 2);
    });
  }

  test(`${zone}: events of one day come in order of time, the first and the last minute too`, () => {
    const project = { project_settings: { startDate: FORMS['a day'](0), endDate: FORMS['a day'](0) } };
    const days = group(project, [event('late', 0, '23:59'), event('noon', 0, '12:00'), event('early', 0, '00:00')]);
    assert.equal(days.length, 1);
    assert.deepEqual(days[0].events.map(({ id }) => id), ['early', 'noon', 'late']);
  });

  test(`${zone}: without a project or events, the days are placeholders that start today`, () => {
    const days = group(null, []);
    assert.equal(days.length, 5);
    assert.equal(days[0].isToday, true);
  });
}
