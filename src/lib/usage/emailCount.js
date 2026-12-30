/**
 * How many emails a set of usage log rows stands for.
 *
 * A usage row is written once per request and carries the number of emails
 * that request sent. A row without a number counts as one email.
 *
 * No database here: the caller passes the totals, so unit tests import this directly.
 */

/** The totals to ask the database for, as a Prisma aggregate selection. */
export const EMAIL_USAGE_TOTALS = Object.freeze({
  _sum: { inputSize: true },
  _count: { _all: true, inputSize: true }
});

/**
 * @param {{ _sum?: { inputSize?: number|null }, _count?: { _all?: number, inputSize?: number } }} totals
 * @returns {number}
 */
export function emailsFromUsageTotals(totals) {
  const sum = Number(totals?._sum?.inputSize) || 0;
  const rows = Number(totals?._count?._all) || 0;
  const rowsWithNumber = Number(totals?._count?.inputSize) || 0;
  return Math.max(0, sum) + Math.max(0, rows - rowsWithNumber);
}

/**
 * The first moment of the month, in the server's local time. The month's
 * email count and the limit check both start from here.
 *
 * @param {Date} [now]
 * @returns {Date}
 */
export function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
