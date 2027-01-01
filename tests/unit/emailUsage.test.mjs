// Run with: node --test tests/unit/emailUsage.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { COST_PER_EMAIL_USD, finishEmailUsage, startEmailUsage } from '../../src/lib/usage/emailUsage.js';
import { saveEmailLogs } from '../../src/lib/email/emailLogStore.js';
import { emailsFromUsageTotals } from '../../src/lib/usage/emailCount.js';

function fakeDb({ failCreate = false, failUpdate = false, failLogs = false } = {}) {
  const rows = [];
  const logs = [];
  return {
    rows,
    logs,
    usage_logs: {
      create: async ({ data, select }) => {
        if (failCreate) throw Object.assign(new Error('connection lost to db.internal.example'), { code: 'P1001' });
        const row = { id: rows.length + 1, ...data };
        rows.push(row);
        assert.deepEqual(select, { id: true });
        return { id: row.id };
      },
      update: async ({ where, data }) => {
        if (failUpdate) throw Object.assign(new Error('connection lost'), { code: 'P1001' });
        Object.assign(rows.find(row => row.id === where.id), data);
      }
    },
    email_logs: {
      createMany: async ({ data }) => {
        if (failLogs) throw new Error('connection lost');
        logs.push(...data);
        return { count: data.length };
      }
    }
  };
}

// What the monthly limit would count from these rows
const counted = rows => {
  const live = rows.filter(row => row.provider === 'resend' && row.success);
  return emailsFromUsageTotals({
    _sum: { inputSize: live.reduce((sum, row) => sum + (row.inputSize || 0), 0) },
    _count: { _all: live.length, inputSize: live.filter(row => row.inputSize !== null && row.inputSize !== undefined).length }
  });
};

const request = { action: 'send_calendar_invites', organizationId: 'org-a', userId: 'user-a', projectId: 10 };

test('the row is written before sending, with what is about to go out', async () => {
  const db = fakeDb();
  const now = new Date(2026, 11, 15, 10, 0, 0);
  const usage = await startEmailUsage({ db, ...request, emails: 40, now });
  assert.deepEqual(usage, { id: 1, emails: 40 });
  assert.deepEqual(db.rows[0], {
    id: 1, provider: 'resend', action: 'send_calendar_invites', organizationId: 'org-a', userId: 'user-a', projectId: 10,
    inputSize: 40, success: true, estimatedCostUsd: 40 * COST_PER_EMAIL_USD, createdAt: now
  });
  // A request cut off right here still counts its 40 emails
  assert.equal(counted(db.rows), 40);
});

test('when the row cannot be written the caller is told, so nothing is sent', async () => {
  const db = fakeDb({ failCreate: true });
  await assert.rejects(startEmailUsage({ db, ...request, emails: 3 }));
  assert.equal(db.rows.length, 0);
});

test('a row needs an organization, an action and a real number of emails', async () => {
  const db = fakeDb();
  for (const bad of [{ organizationId: null }, { organizationId: '' }, { action: '' }, { emails: 0 }, { emails: -2 }, { emails: 1.5 }, { emails: '3' }, { emails: undefined }]) {
    await assert.rejects(startEmailUsage({ db, ...request, emails: 3, ...bad }), JSON.stringify(bad));
  }
  assert.equal(db.rows.length, 0);
});

test('afterwards the row is corrected to what was really sent', async () => {
  const db = fakeDb();
  const usage = await startEmailUsage({ db, ...request, emails: 40 });
  assert.equal(await finishEmailUsage({ db, id: usage.id, emailsSent: 37, errorCode: 'PARTIAL_FAILURE' }), true);
  assert.deepEqual([db.rows[0].inputSize, db.rows[0].success, db.rows[0].errorCode], [37, true, 'PARTIAL_FAILURE']);
  assert.equal(db.rows[0].estimatedCostUsd, 37 * COST_PER_EMAIL_USD);
  assert.equal(counted(db.rows), 37);
});

test('when nothing was sent the row no longer counts', async () => {
  const db = fakeDb();
  const usage = await startEmailUsage({ db, ...request, emails: 12 });
  await finishEmailUsage({ db, id: usage.id, emailsSent: 0 });
  assert.deepEqual([db.rows[0].inputSize, db.rows[0].success, db.rows[0].errorCode], [0, false, 'SEND_FAILED']);
  assert.equal(counted(db.rows), 0);
  const odd = await startEmailUsage({ db, ...request, emails: 5 });
  await finishEmailUsage({ db, id: odd.id, emailsSent: 'many' });
  assert.equal(db.rows[1].success, false);
});

test('a failed correction does not throw and leaves the higher number', async () => {
  const db = fakeDb({ failUpdate: true });
  const usage = await startEmailUsage({ db, ...request, emails: 40 });
  assert.equal(await finishEmailUsage({ db, id: usage.id, emailsSent: 3 }), false);
  assert.equal(counted(db.rows), 40);
});

test('a database that never answers a correction: waited for a few seconds only, said once, and the higher number stays', async (t) => {
  const said = [];
  t.mock.method(console, 'error', (line) => { if (line.startsWith('[')) said.push(line); }); // and not what Node says of itself
  const db = fakeDb();
  const usage = await startEmailUsage({ db, ...request, emails: 40 });
  db.usage_logs.update = () => new Promise(() => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answer;
  const finished = finishEmailUsage({ db, id: usage.id, emailsSent: 3 }).then((value) => { answer = value; });
  t.mock.timers.tick(2999);
  await new Promise(setImmediate);
  assert.equal(answer, undefined);
  t.mock.timers.tick(1);
  await finished;
  assert.deepEqual([answer, counted(db.rows), said], [false, 40, ['[EmailUsage] The database didn\'t answer in time: the usage row may keep the number that was reserved']]);
});

test('the email log is written and waited for', async () => {
  const db = fakeDb();
  const records = [
    { sub_organizationId: 1, recipientEmail: 'a@example.test', status: 'sent' },
    { sub_organizationId: 1, recipientEmail: 'b@example.test', status: 'failed' },
    { sub_organizationId: null, recipientEmail: 'c@example.test' },
    { sub_organizationId: 1 },
    null
  ];
  assert.equal(await saveEmailLogs({ db, records }), 2);
  assert.deepEqual(db.logs.map(row => row.recipientEmail), ['a@example.test', 'b@example.test']);
  assert.equal(await saveEmailLogs({ db, records: [] }), 0);
  assert.equal(await saveEmailLogs({ db, records: undefined }), 0);
});

test('a failed email log does not throw', async () => {
  const db = fakeDb({ failLogs: true });
  assert.equal(await saveEmailLogs({ db, records: [{ sub_organizationId: 1, recipientEmail: 'a@example.test' }] }), 0);
});
