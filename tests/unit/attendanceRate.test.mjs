// The attendance rate: present and late, out of present, late and absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceOf } from '../../src/utils/attendanceRate.js';

test('late counts as came, absent does not', () => {
  assert.deepEqual(attendanceOf({ present: 6, late: 1, absent: 1 }), { came: 7, marked: 8, rate: 88 });
});

test('sessions to come, "not needed" and "excused" change nothing', () => {
  assert.deepEqual(attendanceOf({ present: 3, late: 0, absent: 1, scheduled: 20, not_needed: 5, excused: 2, total: 31 }), { came: 3, marked: 4, rate: 75 });
});

test('nobody marked: no rate, and not 0%', () => {
  for (const counts of [undefined, {}, { present: 0, late: 0, absent: 0 }, { scheduled: 12 }]) {
    assert.deepEqual(attendanceOf(counts), { came: 0, marked: 0, rate: null });
  }
});

test('everybody absent is 0%, everybody there is 100%', () => {
  assert.equal(attendanceOf({ absent: 4 }).rate, 0);
  assert.equal(attendanceOf({ present: 4 }).rate, 100);
});
