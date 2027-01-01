// Run with: node --test tests/unit/projectZone.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { browserTimeZone, clockName, placeName, projectZone } from '../../src/utils/projectZone.js';

test('a project with a time zone has that one, whoever looks', () => {
  for (const own of ['America/Toronto', 'America/Vancouver', 'Asia/Kolkata', 'UTC']) {
    assert.deepEqual(projectZone('America/Vancouver', own), { timeZone: 'America/Vancouver', isMissing: false });
  }
});

test('UTC, nothing and something unreadable are no time zone: the browser has one', () => {
  for (const saved of ['UTC', undefined, null, '', ' ', 'Nowhere/Town', 5]) {
    assert.deepEqual(projectZone(saved, 'America/Toronto'), { timeZone: 'America/Toronto', isMissing: true }, String(saved));
    assert.equal(projectZone(saved, 'Europe/London').isMissing, true, 'London is not UTC: it has summer time');
  }
});

test('a browser in UTC sees a project in UTC, and nothing is missing', () => {
  for (const own of ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT']) {
    assert.deepEqual(projectZone('UTC', own), { timeZone: 'UTC', isMissing: false }, own);
    assert.deepEqual(projectZone(undefined, own), { timeZone: 'UTC', isMissing: false }, own);
  }
});

test('without a second zone it is the one of this browser', () => {
  const before = process.env.TZ;
  process.env.TZ = 'America/Vancouver';
  try {
    assert.equal(browserTimeZone(), 'America/Vancouver');
    assert.deepEqual(projectZone('UTC'), { timeZone: 'America/Vancouver', isMissing: true });
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
});

test('a clock has the name of its place', () => {
  assert.equal(clockName('America/Toronto'), 'Toronto time');
  assert.equal(clockName('America/New_York'), 'New York time');
  assert.equal(clockName('America/Argentina/Buenos_Aires'), 'Buenos Aires time');
  assert.equal(clockName('UTC'), 'UTC');
  assert.equal(placeName('America/New_York'), 'New York');
  assert.equal(placeName('Etc/UTC'), 'UTC');
});
