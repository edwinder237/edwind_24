/**
 * The usage row for a request that sends emails, written so it cannot be lost.
 *
 * The row is what the monthly email limit counts. It is written and awaited
 * BEFORE anything is sent, with the number of emails about to go out, and
 * corrected afterwards to the number really sent. If the request is cut off
 * in between, the row stays and the emails stay counted.
 *
 * The limit is checked AFTER the row is written (reserveEmailSend): a request
 * sends only when the month's total, its own row included, is within the
 * limit. Requests arriving at the same moment each see the other's row, so
 * together they can never send more than the limit allows; at worst both are
 * refused.
 *
 * The database is passed in, so the unit tests run without one.
 */

import { soonWritten } from '../email/afterSending.js';
import { EMAIL_USAGE_TOTALS, emailsFromUsageTotals, monthStart } from './emailCount.js';

/** Estimated cost of one email, in USD. */
export const COST_PER_EMAIL_USD = 0.001;

const wholeNumber = value => (Number.isSafeInteger(value) && value > 0 ? value : 0);

/**
 * Writes the row before sending. Throws when it cannot be written: the caller
 * must then send nothing, because the limit could not be kept.
 *
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {string} params.action - e.g. "send_calendar_invites"
 * @param {string} params.organizationId - The signed-in organization
 * @param {string} [params.userId]
 * @param {number} [params.projectId]
 * @param {number} params.emails - How many emails are about to be sent
 * @param {Date} [params.now] - The request's one "now": the row is dated with it
 * @returns {Promise<{ id: number, emails: number }>}
 */
export async function startEmailUsage({ db, action, organizationId, userId = null, projectId = null, emails, now = new Date() }) {
  const count = wholeNumber(emails);
  if (!organizationId || !action || count === 0) {
    throw new Error('Email usage needs an organization, an action and a number of emails');
  }

  const row = await db.usage_logs.create({
    data: {
      provider: 'resend',
      action,
      organizationId,
      userId,
      projectId,
      inputSize: count,
      success: true,
      estimatedCostUsd: count * COST_PER_EMAIL_USD,
      createdAt: now
    },
    select: { id: true }
  });

  return { id: row.id, emails: count };
}

/**
 * Corrects the row to what was really sent. Never throws, and is waited for a few
 * seconds at most: a correction that fails, or that the database never answers, leaves
 * the earlier, higher number in place, and the send has already happened.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {number} params.id - Id returned by startEmailUsage
 * @param {number} params.emailsSent
 * @param {string|null} [params.errorCode]
 * @returns {Promise<boolean>} Whether the row was corrected
 */
export async function finishEmailUsage({ db, id, emailsSent, errorCode = null }) {
  const sent = wholeNumber(emailsSent);
  const correct = async () => {
    try {
      await db.usage_logs.update({
        where: { id },
        data: {
          inputSize: sent,
          success: sent > 0,
          errorCode: sent > 0 ? errorCode : errorCode || 'SEND_FAILED',
          estimatedCostUsd: sent * COST_PER_EMAIL_USD
        }
      });
      return true;
    } catch (error) {
      console.error('[EmailUsage] Could not correct the usage row:', error?.code || error?.name || 'error');
      return false;
    }
  };
  return soonWritten(correct(), () => {
    console.error('[EmailUsage] The database didn\'t answer in time: the usage row may keep the number that was reserved');
    return false;
  });
}

/** The answer when the row cannot be written or checked: nothing is sent. */
const CANNOT_SEND = Object.freeze({
  allowed: false,
  status: 503,
  body: Object.freeze({ success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' })
});

/**
 * Takes a reservation back: the row is removed, so a refused request leaves
 * nothing behind in any count or screen. When it cannot be removed, it is set
 * to no emails instead. Never throws; only when both fail does the row stay
 * and keep counting.
 *
 * @param {Object} db
 * @param {number} id
 * @returns {Promise<boolean>} Whether the row was removed
 */
async function takeBackEmailUsage(db, id) {
  try {
    await db.usage_logs.delete({ where: { id } });
    return true;
  } catch (error) {
    // The row could not be removed: try once to set it to no emails instead, so it does not
    // count until the end of the month
    try {
      await db.usage_logs.update({
        where: { id },
        data: { inputSize: 0, success: false, errorCode: 'NOT_SENT', estimatedCostUsd: 0 }
      });
      return true;
    } catch (secondError) {
      // No address or name here: only the kind of failure
      console.error('[EmailUsage] Could not take a reservation back; it stays counted:', secondError?.code || secondError?.name || 'error');
      return false;
    }
  }
}

/**
 * Reserves the emails a request is about to send and checks the monthly
 * limit, in that order: two separate statements, so the reservation is
 * already written when the month is counted. Never throws.
 *
 * @param {Object} params
 * @param {Object} params.db
 * @param {string} params.action
 * @param {string} params.organizationId - The signed-in organization
 * @param {string} [params.userId]
 * @param {number} [params.projectId]
 * @param {number} params.emails - How many emails are about to be sent; with none, nothing is reserved
 * @param {Function} params.getSubscription - `organizationId => subscription|null`
 * @param {Function} params.capacityFor - `(subscription, currentUsage, requested) => { hasCapacity, current, limit, available }`
 * @param {string} [params.resource] - Name of the limit, for the answer
 * @param {Date} [params.now] - The request's one "now", used to date the row and to find the month's start
 * @returns {Promise<{ allowed: true, usage: { id: number, emails: number }|null }|{ allowed: false, status: number, body: Object }>}
 */
export async function reserveEmailSend({ db, action, organizationId, userId = null, projectId = null, emails, getSubscription, capacityFor, resource = 'emails_per_month', now = new Date() }) {
  if (wholeNumber(emails) === 0) return { allowed: true, usage: null };

  let usage = null;
  try {
    const subscription = await getSubscription(organizationId);

    // Reserve first ...
    usage = await startEmailUsage({ db, action, organizationId, userId, projectId, emails, now });

    // ... an organization without a subscription row has no limit to check, as before
    if (!subscription) return { allowed: true, usage };

    // ... then count the month, this row and every other row already written included
    const totals = await db.usage_logs.aggregate({
      where: { organizationId, provider: 'resend', success: true, createdAt: { gte: monthStart(now) } },
      ...EMAIL_USAGE_TOTALS
    });
    const usedByOthers = Math.max(0, emailsFromUsageTotals(totals) - usage.emails);
    const check = capacityFor(subscription, usedByOthers, usage.emails);
    if (check.hasCapacity) return { allowed: true, usage };

    // Over the limit: the reservation is taken back and nothing is sent
    await takeBackEmailUsage(db, usage.id);
    return {
      allowed: false,
      status: 403,
      body: {
        error: 'Resource limit exceeded',
        resource,
        message: `You have reached your ${resource} limit`,
        current: check.current,
        limit: check.limit,
        available: check.available,
        upgradeUrl: '/upgrade'
      }
    };
  } catch (error) {
    console.error('[EmailUsage] Could not reserve the emails:', error?.code || error?.name || 'error');
    // A row that was written but could not be checked is taken back; if that fails too it stays and keeps counting
    if (usage) await takeBackEmailUsage(db, usage.id);
    return CANNOT_SEND;
  }
}
