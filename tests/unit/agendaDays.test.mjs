// Run with: node --test tests/unit/agendaDays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupEventsByDay } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/eventsByDay.js';

const at = (dayOffset, hour = 9) => {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  date.setDate(date.getDate() + dayOffset);
  return date;
};
const event = (id, dayOffset, hour) => ({ id, start: at(dayOffset, hour).toISOString() });
const project = (from, to) => ({ project_settings: { startDate: at(from).toISOString(), endDate: at(to).toISOString() } });

test('a day without events keeps its number', () => {
  // Two days ago has an event, yesterday has none, today has one
  const days = groupEventsByDay(project(-2, 2), [event(1, -2), event(2, 0)]);
  assert.deepEqual(days.map((day) => day.dayNumber), [1, 2, 3, 4, 5]);
  assert.deepEqual(days.map((day) => day.events.length), [1, 0, 1, 0, 0]);
  assert.equal(days.find((day) => day.isToday).dayNumber, 3);
});

test('days before the first event count', () => {
  const days = groupEventsByDay(project(-3, 1), [event(1, 0)]);
  assert.equal(days.find((day) => day.isToday).dayNumber, 4);
});

test('a project that is not running today has no today', () => {
  assert.equal(groupEventsByDay(project(3, 5), [event(1, 3)]).some((day) => day.isToday), false);
  assert.equal(groupEventsByDay(project(-5, -3), [event(1, -4)]).some((day) => day.isToday), false);
});

test('events outside the project dates set the days instead', () => {
  const days = groupEventsByDay(project(-2, 0), [event(1, -1), event(2, 2)]);
  assert.equal(days.length, 4);
  assert.equal(days.find((day) => day.isToday).dayNumber, 2);
});

test('events of one day come in order of time', () => {
  const [day] = groupEventsByDay(project(0, 0), [event('late', 0, 15), event('early', 0, 8)]);
  assert.deepEqual(day.events.map(({ id }) => id), ['early', 'late']);
});

test('without a project or events, the days are placeholders that start today', () => {
  const days = groupEventsByDay(null, []);
  assert.equal(days.length, 5);
  assert.equal(days[0].isToday, true);
});
