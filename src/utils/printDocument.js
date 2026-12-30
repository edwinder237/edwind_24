/**
 * The page written into the print window, and the settings of the preview frame.
 *
 * The schedule page comes from the server as HTML. It is shown as a document
 * that may display text, images and styles and may do nothing else: no
 * script, no plug-in, no form, no change of base address.
 *
 * No imports, so unit tests load this directly.
 */

/** What the print window's document is allowed to do. */
export const PRINT_DOCUMENT_POLICY = [
  "default-src 'none'",
  'img-src https: data:',
  "style-src 'unsafe-inline' https:",
  'font-src https: data:',
  "script-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

/** The preview frame runs nothing and belongs to no site: an empty sandbox. */
export const PREVIEW_FRAME_SANDBOX = '';

/**
 * @param {string} html - The schedule page from the server
 * @param {string} [printStyles] - A style block added for printing
 * @returns {string} The page with the policy as the first thing in its head, and the print styles as the last
 */
export function buildPrintDocument(html, printStyles = '') {
  const page = typeof html === 'string' ? html : '';
  const policy = `<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_POLICY}">`;

  // The policy must come before anything it is meant to stop
  const headOpen = page.match(/<head[^>]*>/i);
  const withPolicy = headOpen
    ? page.replace(headOpen[0], `${headOpen[0]}${policy}`)
    : `<!DOCTYPE html><html><head>${policy}</head><body>${page}</body></html>`;

  return printStyles && /<\/head>/i.test(withPolicy) ? withPolicy.replace(/<\/head>/i, `${printStyles}</head>`) : withPolicy;
}
