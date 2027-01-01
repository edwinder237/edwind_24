import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCourseDurationFromModules, courseMinutes } from '../../src/utils/durationCalculations.js';

const moduleOf = (...minutes) => ({ activities: minutes.map((duration) => ({ duration })) });

test('a course is as long as its activities', () => {
  for (const minutes of [courseMinutes, calculateCourseDurationFromModules]) assert.equal(minutes([moduleOf(30, 45), moduleOf(15)]), 90);
});

test('a course without minutes has none to show, and an hour to plan', () => {
  for (const modules of [undefined, null, [], [{}], [moduleOf()], [moduleOf(null, 0)], [null]]) {
    assert.equal(courseMinutes(modules), 0);
    assert.equal(calculateCourseDurationFromModules(modules), 60);
  }
});
