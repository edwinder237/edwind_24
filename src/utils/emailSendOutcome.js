/**
 * How a batch of emails went, for the message a screen shows afterwards.
 *
 * No imports, so unit tests load this directly.
 */

const count = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);

/**
 * @param {Object} summary - `{ emailsSent, emailsFailed, emailsSkipped }` from the answer of a send
 * @returns {{ sent: number, failed: number, skipped: number, nobodySent: boolean, color: 'success'|'warning', headline: string }}
 */
export function emailSendOutcome(summary) {
  const sent = count(summary?.emailsSent);
  const failed = count(summary?.emailsFailed);
  const skipped = count(summary?.emailsSkipped);
  const nobodySent = sent === 0;

  let headline = 'Email sending completed!';
  if (nobodySent) {
    headline = skipped > 0 ? `No emails were sent: ${skipped} skipped.` : 'No emails were sent.';
  }

  return {
    sent,
    failed,
    skipped,
    nobodySent,
    // Green only when something went out and nothing failed
    color: failed > 0 || nobodySent ? 'warning' : 'success',
    headline
  };
}
