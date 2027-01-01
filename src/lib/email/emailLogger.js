/**
 * Email Logger Utility
 *
 * Fire-and-forget async logging to track individual sent emails.
 * Uses setImmediate to defer database writes and avoid blocking API responses.
 * Mirrors the pattern in src/lib/usage/usageLogger.js.
 */

import prisma from '../prisma';
import { saveEmailLogs } from './emailLogStore.js';
import { logFailure } from '../errors/errorLog.js';

/** How long an answer waits for the log of its emails, once they are all sent */
export const LOG_WAIT_MS = 3000;

/**
 * Log a single email send (fire-and-forget).
 *
 * @param {Object} params
 * @param {number} params.sub_organizationId
 * @param {string} params.recipientEmail
 * @param {string} [params.recipientName]
 * @param {string} [params.recipientType] - "participant", "instructor", "contact", "admin"
 * @param {string} params.subject
 * @param {string} params.emailType - "credentials", "event_access", "module_link", "survey", "calendar_invite"
 * @param {string} params.status - "sent", "failed", "skipped"
 * @param {string} [params.errorMessage]
 * @param {string} [params.resendEmailId]
 * @param {number} [params.projectId]
 * @param {string} [params.projectTitle]
 * @param {number} [params.eventId]
 * @param {string} [params.participantId]
 * @param {string} [params.sentByUserId]
 * @param {string} [params.sentByUserName]
 */
export function logEmail(params) {
  if (!params.sub_organizationId || !params.recipientEmail) return;

  setImmediate(async () => {
    try {
      await prisma.email_logs.create({ data: params });
    } catch (error) {
      logFailure('[EmailLogger] Failed to log email:', error);
    }
  });
}

/**
 * Log multiple emails in a single batch (fire-and-forget).
 * More efficient than individual logEmail calls for batch sends.
 *
 * @param {Array<Object>} records - Array of email log params (same shape as logEmail)
 */
export function logEmailBatch(records) {
  const valid = records.filter(r => r.sub_organizationId && r.recipientEmail);
  if (valid.length === 0) return;

  setImmediate(async () => {
    try {
      await prisma.email_logs.createMany({ data: valid });
    } catch (error) {
      logFailure('[EmailLogger] Failed to log email batch:', error);
    }
  });
}

/**
 * Log emails and wait for the write, so the rows are not lost when the
 * request ends. Never throws.
 *
 * @param {Array<Object>} records - Array of email log params (same shape as logEmail)
 * @returns {Promise<number>} How many rows were written
 */
export const logEmailsNow = records => saveEmailLogs({ db: prisma, records });

/**
 * The log of emails that go out one after another: each is written as soon as it is sent, so that it is there when the
 * mail service says what became of it. Writing neither stops the sending nor holds it up.
 *
 * @returns {{ add: (record: Object) => void, written: () => Promise<void> }} `written` waits for all of them, a few
 *   seconds at most: to be awaited before the answer, or the last ones are lost when the request ends
 */
export function logEachEmail() {
  const writes = [];
  let open = 0;
  return {
    add: (record) => {
      open += 1;
      writes.push(logEmailsNow([record]).finally(() => { open -= 1; }));
    },
    written: async () => {
      let timer;
      const longEnough = new Promise((resolve) => { timer = setTimeout(resolve, LOG_WAIT_MS); });
      await Promise.race([Promise.all(writes), longEnough]);
      clearTimeout(timer);
      if (open > 0) console.error(`[EmailLogger] The database didn't answer in time: ${open} of ${writes.length} emails may be missing in the log`);
    },
  };
}
