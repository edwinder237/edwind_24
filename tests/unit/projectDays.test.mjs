// Run with: node --test tests/unit/projectDays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { countProjectDays } from '../../src/utils/projectDays.js';

const at = (month, day, ...time) => new Date(2026, month - 1, day, ...time).toISOString();

test('the first and the last day both count', () => {
  assert.equal(countProjectDays(at(1, 5), at(1, 9)), 5);
  assert.equal(countProjectDays(at(1, 5), at(1, 5)), 1);
  assert.equal(countProjectDays(at(1, 1), at(1, 30)), 30);
});

test('the time of day the dates were saved with does not matter', () => {
  assert.equal(countProjectDays(at(1, 5, 9), at(1, 9, 9, 0, 0, 1)), 5);
  assert.equal(countProjectDays(at(1, 5, 9), at(1, 5, 17)), 1);
  assert.equal(countProjectDays(at(1, 5, 17), at(1, 9, 9)), 5);
});

test('a change of the clocks in between does not matter', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Toronto';
  try {
    assert.equal(countProjectDays(at(10, 15), at(11, 15)), 32);
    assert.equal(countProjectDays(at(3, 1), at(3, 31)), 31);
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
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
