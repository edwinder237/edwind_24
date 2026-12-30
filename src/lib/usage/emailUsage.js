/**
 * The usage row for a request that sends emails, written so it cannot be lost.
 *
 * The row is what the monthly email limit counts. It is written and awaited
 * BEFORE anything is sent, with the number of emails about to go out, and
 * corrected afterwards to the number really sent. If the request is cut off
 * in between, the row stays and the emails stay counted.
 *
 * The database is passed in, so the unit tests run without one.
 */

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
 * @returns {Promise<{ id: number, emails: number }>}
 */
export async function startEmailUsage({ db, action, organizationId, userId = null, projectId = null, emails }) {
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
      estimatedCostUsd: count * COST_PER_EMAIL_USD
    },
    select: { id: true }
  });

  return { id: row.id, emails: count };
}

/**
 * Corrects the row to what was really sent. Never throws: a failed correction
 * leaves the earlier, higher number in place, and the send has already happened.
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
}
