/**
 * Activity links (activities.contentUrl): only empty, http or https.
 *
 * The screens send a link as it was typed, so a link typed without its
 * scheme (example.com/page) is read as https. Anything with another scheme
 * is refused. Pure functions, used by the API routes and by the screens that
 * open a link.
 */

import { safeHttpUrl } from '../email/safeHtml.js';
import { ValidationError } from '../errors/index.js';

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// A file name typed alone ("slides.pdf") is not a website, even where the
// ending is also a domain ending (.mov, .zip)
const FILE_NAME_ALONE = /^[^/?#]+\.(pdf|docx?|pptx?|xlsx?|csv|txt|zip|mov|mp4|mp3|png|jpe?g|gif)(?:[?#].*)?$/i;

// "example.com:8080/page": a host with a dot, then a port
const HOST_WITH_PORT = /^[^/:]*\.[^/:]*:\d+(?:[/?#]|$)/;

/**
 * The link to open or save, as http(s), or null when it is not one.
 * A link typed without a scheme is read as https, but only when it starts
 * with a host that has a dot ("example.com/page", "//example.com/page",
 * "example.com:8080/page"). A relative path ("/files/x.pdf", "./x",
 * "docs/page"), a host without a dot ("localhost:3000") or a file name
 * alone ("slides.pdf") is not a link; typed with https:// in front, it is.
 * @param {unknown} value
 * @returns {string|null}
 */
export function httpLink(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (HAS_SCHEME.test(text) && !HOST_WITH_PORT.test(text)) return safeHttpUrl(text);

  // Without a scheme
  if (text.startsWith('.') || (text.startsWith('/') && !text.startsWith('//'))) return null;
  if (FILE_NAME_ALONE.test(text.replace(/^\/\//, ''))) return null;
  const link = safeHttpUrl(text.startsWith('//') ? `https:${text}` : `https://${text}`);
  if (!link) return null;
  return new URL(link).hostname.includes('.') ? link : null;
}

/**
 * An activity link from a request.
 *   undefined          not sent: leave as is (undefined)
 *   null or empty      no link ('')
 *   equal to saved     kept as it is, so an activity saved before this rule
 *                      can still be edited
 *   anything else      must be http(s); a link without a scheme gets https
 * @param {unknown} value
 * @param {string|null} [saved] - The activity's saved link, on an update
 * @returns {string|undefined}
 * @throws {ValidationError}
 */
export function readContentUrl(value, saved = undefined) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return '';
  if (saved !== undefined && saved !== null && saved !== '' && value === saved) return value;
  const link = httpLink(value);
  if (!link) throw new ValidationError('The link must start with http:// or https://');
  return link;
}
