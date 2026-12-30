// Run with: node --test tests/unit/emailCount.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EMAIL_USAGE_TOTALS, emailsFromUsageTotals } from '../../src/lib/usage/emailCount.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('emails are the sum of what each request sent', () => {
  // three rows: 12 emails, 1 email, 40 emails
  assert.equal(emailsFromUsageTotals({ _sum: { inputSize: 53 }, _count: { _all: 3, inputSize: 3 } }), 53);
});

test('a row without a number counts as one email', () => {
  // two rows with numbers (12 + 3) and four without
  assert.equal(emailsFromUsageTotals({ _sum: { inputSize: 15 }, _count: { _all: 6, inputSize: 2 } }), 19);
  assert.equal(emailsFromUsageTotals({ _sum: { inputSize: null }, _count: { _all: 4, inputSize: 0 } }), 4);
});

test('no rows, or nothing usable, is zero', () => {
  assert.equal(emailsFromUsageTotals({ _sum: { inputSize: null }, _count: { _all: 0, inputSize: 0 } }), 0);
  for (const nothing of [undefined, null, {}, { _sum: {}, _count: {} }, { _sum: { inputSize: -5 }, _count: { _all: 1, inputSize: 1 } }]) {
    assert.equal(emailsFromUsageTotals(nothing), 0);
  }
});

test('the monthly limit asks the database for these totals, not for a row count', () => {
  assert.deepEqual(EMAIL_USAGE_TOTALS, { _sum: { inputSize: true }, _count: { _all: true, inputSize: true } });
  const source = readFileSync(`${root}src/lib/features/subscriptionService.js`, 'utf8');
  const start = source.indexOf('// Emails sent this month');
  const block = source.slice(start, source.indexOf('// Total training recipients', start));
  assert.match(block, /prisma\.usage_logs\.aggregate\(\{/);
  assert.match(block, /\.\.\.EMAIL_USAGE_TOTALS/);
  assert.match(block, /\.then\(emailsFromUsageTotals\)/);
  assert.match(block, /provider: 'resend',\s+success: true,\s+createdAt: \{ gte: monthStart \}/);
  assert.ok(!/usage_logs\.count\(/.test(block));
});
