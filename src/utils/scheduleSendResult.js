/**
 * What the schedule screen says after a schedule was sent.
 *
 * No imports, so unit tests load this directly.
 */

/**
 * @param {Object} params
 * @param {string[]} params.recipients - The "To" addresses the sender chose
 * @param {Object} params.result - The answer of the send: may carry `pdfRequested` and `pdfAttached`
 * @returns {{ type: 'success'|'warning', message: string, showForMs: number }}
 */
export function scheduleSentNotice({ recipients, result }) {
  const list = Array.isArray(recipients) ? recipients : [];
  const who = list.length === 1 ? list[0] : `${list.length} recipients`;

  // The PDF was asked for and could not be made: the email went out without it
  if (result?.pdfRequested === true && result?.pdfAttached !== true) {
    return {
      type: 'warning',
      message: `Schedule sent to ${who}, but the PDF could not be attached.`,
      showForMs: 10000
    };
  }

  return { type: 'success', message: `Schedule sent to ${who}`, showForMs: 3000 };
}
