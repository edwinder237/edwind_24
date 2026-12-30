/**
 * What the schedule screen says after a schedule or calendar invites were sent.
 *
 * No imports, so unit tests load this directly.
 */

const NORMAL_MS = 3000;
const WARNING_MS = 10000;

/**
 * @param {Object} result - The answer of the send: may carry `eventsLeftOut`
 * @returns {string} A sentence for the events that were left out, or an empty text
 */
function leftOutText(result) {
  const count = Number.isSafeInteger(result?.eventsLeftOut) && result.eventsLeftOut > 0 ? result.eventsLeftOut : 0;
  if (count === 0) return '';
  return count === 1
    ? '1 event was left out: it was not found in this project.'
    : `${count} events were left out: they were not found in this project.`;
}

/**
 * @param {Object} params
 * @param {string[]} params.recipients - The "To" addresses the sender chose
 * @param {Object} params.result - The answer of the send: may carry `pdfRequested`, `pdfAttached` and `eventsLeftOut`
 * @returns {{ type: 'success'|'warning', message: string, showForMs: number }}
 */
export function scheduleSentNotice({ recipients, result }) {
  const list = Array.isArray(recipients) ? recipients : [];
  const who = list.length === 1 ? list[0] : `${list.length} recipients`;

  // The PDF was asked for and could not be made: the email went out without it
  const pdfMissing = result?.pdfRequested === true && result?.pdfAttached !== true;
  const leftOut = leftOutText(result);
  if (!pdfMissing && !leftOut) return { type: 'success', message: `Schedule sent to ${who}`, showForMs: NORMAL_MS };

  const sent = `Schedule sent to ${who}${pdfMissing ? ', but the PDF could not be attached' : ''}.`;
  return { type: 'warning', message: leftOut ? `${sent} ${leftOut}` : sent, showForMs: WARNING_MS };
}

/**
 * @param {Object} params
 * @param {string} params.message - What the screen says when everything went out
 * @param {Object} params.result - The answer of the send: may carry `eventsLeftOut`
 * @returns {{ type: 'success'|'warning', message: string, showForMs: number }}
 */
export function invitesSentNotice({ message, result }) {
  const leftOut = leftOutText(result);
  return leftOut
    ? { type: 'warning', message: `${message} ${leftOut}`, showForMs: WARNING_MS }
    : { type: 'success', message, showForMs: NORMAL_MS };
}
