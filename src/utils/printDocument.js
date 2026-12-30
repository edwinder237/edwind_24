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

/** A tag that would send the window somewhere else after a delay. */
// [^<>] keeps each attempt inside one tag, so a page full of unclosed tags cannot make this slow
const REFRESH_TAG = /<meta\b[^<>]*http-equiv\s*=\s*["']?\s*refresh\b[^<>]*>/gi;

/**
 * @param {string} html - The schedule page from the server
 * @param {string} [printStyles] - A style block added for printing
 * @returns {string} The page with the policy written first, right after the doctype, and the print styles in its head
 */
export function buildPrintDocument(html, printStyles = '') {
  const page = (typeof html === 'string' ? html : '').replace(REFRESH_TAG, '');
  const policy = `<meta http-equiv="Content-Security-Policy" content="${PRINT_DOCUMENT_POLICY}">`;

  // The policy is written before everything else in the page, whatever the page contains: nothing
  // in it (a comment, an attribute, another tag that looks like a head) can come before it
  const doctype = page.match(/^\s*<!doctype[^>]*>/i);
  const rest = doctype ? page.slice(doctype[0].length) : page;
  const styled = printStyles
    ? (/<\/head>/i.test(rest) ? rest.replace(/<\/head>/i, `${printStyles}</head>`) : `${printStyles}${rest}`)
    : rest;

  return `${doctype ? doctype[0].trim() : '<!DOCTYPE html>'}${policy}${styled}`;
}

/**
 * The page shown in the preview frame: the same page, with the same policy
 * and without a refresh tag. The frame's empty sandbox comes on top.
 *
 * @param {string} html
 * @returns {string}
 */
export function buildPreviewDocument(html) {
  return buildPrintDocument(html);
}
