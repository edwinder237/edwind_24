// Run with: node --test tests/unit/emailReservation.test.mjs
//
// The emails a request is about to send are reserved first, and the monthly
// limit is checked with them counted. An in-memory stand-in for the usage
// table; two requests "at the same moment" are made by holding every count
// until both rows are written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveEmailSend, finishEmailUsage } from '../../src/lib/usage/emailUsage.js';
import { monthStart } from '../../src/lib/usage/emailCount.js';

const NOW = new Date(2026, 11, 15, 10, 0, 0);
const LAST_MONTH = new Date(2026, 10, 28, 10, 0, 0);

function fakeDb({ existing = [], holdCountsUntilRows = 0, failCreate = false, failCount = false, failUpdate = false, failDelete = false } = {}) {
  const rows = existing.map((row, index) => ({ id: index + 1, provider: 'resend', success: true, createdAt: NOW, ...row }));
  let nextId = rows.length + 1;
  let written = 0;
  const waiting = [];
  const release = () => { if (written >= holdCountsUntilRows) waiting.splice(0).forEach(resume => resume()); };
  return {
    rows,
    usage_logs: {
      create: async ({ data }) => {
        if (failCreate) throw Object.assign(new Error('connection lost'), { code: 'P1001' });
        const row = { id: nextId++, ...data };
        rows.push(row);
        written++;
        release();
        return { id: row.id };
      },
      aggregate: async ({ where }) => {
        if (written < holdCountsUntilRows) await new Promise(resume => waiting.push(resume));
        if (failCount) throw Object.assign(new Error('connection lost'), { code: 'P1001' });
        const counted = rows.filter(row =>
          row.organizationId === where.organizationId && row.provider === where.provider && row.success === where.success && row.createdAt >= where.createdAt.gte
        );
        const withNumber = counted.filter(row => row.inputSize !== null && row.inputSize !== undefined);
        return { _sum: { inputSize: withNumber.reduce((sum, row) => sum + row.inputSize, 0) }, _count: { _all: counted.length, inputSize: withNumber.length } };
      },
      update: async ({ where, data }) => {
        if (failUpdate) throw Object.assign(new Error('connection lost'), { code: 'P1001' });
        Object.assign(rows.find(row => row.id === where.id), data);
      },
      delete: async ({ where }) => {
        if (failDelete) throw Object.assign(new Error('connection lost'), { code: 'P1001' });
        rows.splice(rows.findIndex(row => row.id === where.id), 1);
      }
    }
  };
}

// A plan with a monthly limit; -1 means no limit
const plan = limit => ({
  getSubscription: async () => ({ planId: 'test', limit }),
  capacityFor: (subscription, currentUsage, requested) =>
    subscription.limit === -1
      ? { hasCapacity: true, current: currentUsage, limit: -1, available: -1 }
      : { hasCapacity: subscription.limit - currentUsage >= requested, current: currentUsage, limit: subscription.limit, available: subscription.limit - currentUsage }
});

const request = { action: 'send_calendar_invites', organizationId: 'org-a', userId: 'user-a', projectId: 10, now: NOW };
const counting = db => db.rows.filter(row => row.organizationId === 'org-a' && row.success).reduce((sum, row) => sum + (row.inputSize ?? 1), 0);

test('within the limit: the emails are reserved and the send may go ahead', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 60 }] });
  const reservation = await reserveEmailSend({ db, ...request, emails: 40, ...plan(100) });
  assert.deepEqual(reservation, { allowed: true, usage: { id: 2, emails: 40 } });
  assert.equal(counting(db), 100);
  // the row is dated with the request's one "now", the same moment the month's start is taken from
  assert.equal(db.rows[1].createdAt, NOW);
});

test('a request at the very start of a month counts in that month, whatever the clock says a moment later', async () => {
  const firstMoment = new Date(2027, 0, 1, 0, 0, 0, 0);
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 100, createdAt: new Date(2026, 11, 31, 23, 59, 59) }] });
  const reservation = await reserveEmailSend({ db, ...request, now: firstMoment, emails: 100, ...plan(100) });
  assert.equal(reservation.allowed, true, 'last month is not counted');
  assert.equal((await reserveEmailSend({ db, ...request, now: firstMoment, emails: 1, ...plan(100) })).allowed, false, 'its own row is counted');
});

test('over the limit: refused with the usual answer, and the reservation is taken back', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 61 }] });
  const reservation = await reserveEmailSend({ db, ...request, emails: 40, ...plan(100) });
  assert.deepEqual(reservation, {
    allowed: false,
    status: 403,
    body: { error: 'Resource limit exceeded', resource: 'emails_per_month', message: 'You have reached your emails_per_month limit', current: 61, limit: 100, available: 39, upgradeUrl: '/upgrade' }
  });
  // the refused reservation is gone: it shows in no count, list or screen
  assert.equal(db.rows.length, 1);
  assert.equal(counting(db), 61);
});

test('a refused reservation that cannot be removed is set to no emails instead', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 61 }], failDelete: true });
  const reservation = await reserveEmailSend({ db, ...request, emails: 40, ...plan(100) });
  assert.deepEqual([reservation.allowed, reservation.status], [false, 403]);
  assert.deepEqual([db.rows[1].inputSize, db.rows[1].success, db.rows[1].errorCode, db.rows[1].estimatedCostUsd], [0, false, 'NOT_SENT', 0]);
  assert.equal(counting(db), 61, 'it no longer counts');
  // and the next request that fits is not held back by it
  assert.equal((await reserveEmailSend({ db: Object.assign(db, {}), ...request, emails: 39, ...plan(100) })).allowed, true);
});

test('a refused reservation that can neither be removed nor corrected stays counted, and the request is still refused', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 61 }], failDelete: true, failUpdate: true });
  const logged = [];
  const original = console.error;
  console.error = (...parts) => logged.push(parts.join(' '));
  let reservation;
  try {
    reservation = await reserveEmailSend({ db, ...request, emails: 40, ...plan(100) });
  } finally {
    console.error = original;
  }
  assert.deepEqual([reservation.allowed, reservation.status], [false, 403]);
  assert.equal(counting(db), 101);
  // what is logged says what failed, and names no organization, person or address
  assert.equal(logged.length, 1);
  assert.match(logged[0], /Could not take a reservation back; it stays counted: P1001$/);
  for (const private_ of ['org-a', 'user-a', '@', 'connection lost']) assert.ok(!logged[0].includes(private_), private_);
});

// Two requests, A and B, whose steps are run in a given order
async function interleave(order, { used, limit, a, b }) {
  const shared = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: used }] });
  const steps = [...order];
  const waiting = [];
  const turn = label => new Promise(resume => {
    const attempt = () => (steps[0] === label ? resume() : waiting.push(attempt));
    attempt();
  });
  const done = () => { steps.shift(); waiting.splice(0).forEach(attempt => attempt()); };
  const client = name => ({
    usage_logs: {
      create: async query => { await turn(`${name}:write`); const row = await shared.usage_logs.create(query); done(); return row; },
      aggregate: async query => { await turn(`${name}:count`); const totals = await shared.usage_logs.aggregate(query); done(); return totals; },
      update: shared.usage_logs.update,
      delete: shared.usage_logs.delete
    }
  });
  const [first, second] = await Promise.all([
    reserveEmailSend({ db: client('A'), ...request, emails: a, ...plan(limit) }),
    reserveEmailSend({ db: client('B'), ...request, emails: b, ...plan(limit) })
  ]);
  const allowed = [first, second].filter(result => result.allowed).reduce((sum, result) => sum + result.usage.emails, 0);
  return { first, second, allowed, counted: counting(shared) };
}

test('two requests interleaved in every order never pass the limit together', async () => {
  const ORDERS = [
    ['A:write', 'A:count', 'B:write', 'B:count'], // one after the other
    ['B:write', 'B:count', 'A:write', 'A:count'],
    ['A:write', 'B:write', 'A:count', 'B:count'], // both written before either counts
    ['A:write', 'B:write', 'B:count', 'A:count'],
    ['B:write', 'A:write', 'A:count', 'B:count'],
    ['B:write', 'A:write', 'B:count', 'A:count']
  ];
  for (const order of ORDERS) {
    // 60 used of 100; each asks for 30: one alone fits, both together do not
    const { first, second, allowed, counted } = await interleave(order, { used: 60, limit: 100, a: 30, b: 30 });
    assert.ok(60 + allowed <= 100, `${order.join(' ')}: within the limit`);
    assert.equal(counted, 60 + allowed, `${order.join(' ')}: only what may be sent stays counted`);
    const oneAfterTheOther = order[1].endsWith(':count');
    if (oneAfterTheOther) {
      const firstToRun = order[0].startsWith('A') ? first : second;
      const secondToRun = order[0].startsWith('A') ? second : first;
      assert.deepEqual([firstToRun.allowed, secondToRun.allowed], [true, false], `${order.join(' ')}: the first is sent, the second refused`);
    } else {
      assert.deepEqual([first.allowed, second.allowed], [false, false], `${order.join(' ')}: each sees the other's row`);
    }
  }
});

test('two requests that fit together both go ahead, in every order', async () => {
  for (const order of [['A:write', 'B:write', 'A:count', 'B:count'], ['A:write', 'B:write', 'B:count', 'A:count'], ['A:write', 'A:count', 'B:write', 'B:count']]) {
    const { first, second, counted } = await interleave(order, { used: 40, limit: 100, a: 30, b: 30 });
    assert.deepEqual([first.allowed, second.allowed], [true, true], order.join(' '));
    assert.equal(counted, 100);
  }
});

test('a request larger than what is left is refused, and a smaller one after it still fits', async () => {
  const { first, second, counted } = await interleave(['A:write', 'A:count', 'B:write', 'B:count'], { used: 60, limit: 100, a: 41, b: 40 });
  assert.deepEqual([first.allowed, second.allowed], [false, true]);
  assert.equal(counted, 100);
});

test('only this organization, this month, and rows that count are counted', async () => {
  const db = fakeDb({ existing: [
    { organizationId: 'org-b', inputSize: 500 },
    { organizationId: 'org-a', inputSize: 500, createdAt: LAST_MONTH },
    { organizationId: 'org-a', inputSize: 500, success: false },
    { organizationId: 'org-a', inputSize: 500, provider: 'gemini' },
    { organizationId: 'org-a' } // an old row without a number counts as one
  ] });
  const reservation = await reserveEmailSend({ db, ...request, emails: 99, ...plan(100) });
  assert.equal(reservation.allowed, true);
  assert.equal((await reserveEmailSend({ db, ...request, emails: 1, ...plan(100) })).allowed, false);
  assert.ok(monthStart(NOW) <= NOW && monthStart(NOW).getDate() === 1 && monthStart(NOW).getHours() === 0);
});

test('two requests at the same moment cannot pass the limit together', async () => {
  // 60 used, limit 100, two requests of 30: one alone fits, both together do not
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 60 }], holdCountsUntilRows: 2 });
  const [first, second] = await Promise.all([
    reserveEmailSend({ db, ...request, emails: 30, ...plan(100) }),
    reserveEmailSend({ db, ...request, emails: 30, ...plan(100) })
  ]);
  const allowedEmails = [first, second].filter(result => result.allowed).reduce((sum, result) => sum + result.usage.emails, 0);
  assert.ok(60 + allowedEmails <= 100, 'what may be sent stays within the limit');
  assert.equal(counting(db), 60 + allowedEmails);
  // with every count held until both rows exist, each sees the other: both are refused
  assert.deepEqual([first.allowed, second.allowed], [false, false]);
  assert.deepEqual([first.status, second.status], [403, 403]);
});

test('two requests at the same moment that fit together both go ahead', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 40 }], holdCountsUntilRows: 2 });
  const results = await Promise.all([
    reserveEmailSend({ db, ...request, emails: 30, ...plan(100) }),
    reserveEmailSend({ db, ...request, emails: 30, ...plan(100) })
  ]);
  assert.deepEqual(results.map(result => result.allowed), [true, true]);
  assert.equal(counting(db), 100);
});

test('checking before writing would have let both through (what this replaces)', async () => {
  // the old order, for contrast: both read 60, both pass, 120 would be sent
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 60 }] });
  const { capacityFor, getSubscription } = plan(100);
  const subscription = await getSubscription();
  const readBoth = [capacityFor(subscription, 60, 30).hasCapacity, capacityFor(subscription, 60, 30).hasCapacity];
  assert.deepEqual(readBoth, [true, true]);
  assert.ok(60 + 30 + 30 > 100);
  assert.equal(db.rows.length, 1);
});

test('no limit on the plan, or no subscription row: allowed, and the emails are still recorded', async () => {
  const unlimited = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 100000 }] });
  assert.equal((await reserveEmailSend({ db: unlimited, ...request, emails: 500, ...plan(-1) })).allowed, true);
  assert.equal(counting(unlimited), 100500);

  const none = fakeDb();
  let asked = 0;
  const reservation = await reserveEmailSend({ db: none, ...request, emails: 5, getSubscription: async () => null, capacityFor: () => { asked++; return { hasCapacity: false }; } });
  assert.deepEqual(reservation, { allowed: true, usage: { id: 1, emails: 5 } });
  assert.equal(asked, 0);
  assert.equal(counting(none), 5);
});

test('with no emails to send, nothing is reserved', async () => {
  const db = fakeDb();
  for (const emails of [0, -1, undefined, null, '3', 1.5]) {
    assert.deepEqual(await reserveEmailSend({ db, ...request, emails, ...plan(100) }), { allowed: true, usage: null });
  }
  assert.equal(db.rows.length, 0);
});

test('when the row cannot be written, or the month cannot be counted, nothing is sent', async () => {
  const cannot = { allowed: false, status: 503, body: { success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' } };

  const noWrite = fakeDb({ failCreate: true });
  assert.deepEqual(await reserveEmailSend({ db: noWrite, ...request, emails: 3, ...plan(100) }), cannot);
  assert.equal(noWrite.rows.length, 0);

  const noCount = fakeDb({ failCount: true });
  assert.deepEqual(await reserveEmailSend({ db: noCount, ...request, emails: 3, ...plan(100) }), cannot);
  assert.equal(noCount.rows.length, 0, 'the reservation that could not be checked is taken back');

  const noSubscription = fakeDb();
  assert.deepEqual(await reserveEmailSend({ db: noSubscription, ...request, emails: 3, getSubscription: async () => { throw new Error('provider down'); }, capacityFor: plan(100).capacityFor }), cannot);
  assert.equal(noSubscription.rows.length, 0);

  // count fails AND the row can neither be removed nor corrected: it stays and keeps counting, and still nothing is sent
  const stuck = fakeDb({ failCount: true, failDelete: true, failUpdate: true });
  assert.deepEqual(await reserveEmailSend({ db: stuck, ...request, emails: 3, ...plan(100) }), cannot);
  assert.equal(counting(stuck), 3);
});

test('after sending, the reservation is corrected to what really went out', async () => {
  const db = fakeDb({ existing: [{ organizationId: 'org-a', inputSize: 60 }] });
  const { usage } = await reserveEmailSend({ db, ...request, emails: 40, ...plan(100) });
  await finishEmailUsage({ db, id: usage.id, emailsSent: 35, errorCode: 'PARTIAL_FAILURE' });
  assert.equal(counting(db), 95);
  assert.equal((await reserveEmailSend({ db, ...request, emails: 5, ...plan(100) })).allowed, true);
  assert.equal((await reserveEmailSend({ db, ...request, emails: 1, ...plan(100) })).allowed, false);
});
