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
// "example.com:8080/page": a host with a dot, then a port
const HOST_WITH_PORT = /^[^/:]*\.[^/:]*:\d+(?:[/?#]|$)/;

/**
 * The link to open or save, as http(s), or null when it is not one.
 * A link typed without a scheme is read as https, but only when it starts
 * with a host that has a dot ("example.com/page", "//example.com/page",
 * "example.com:8080/page"). A relative path ("/files/x.pdf", "./x",
 * "docs/page") or a host without a dot ("localhost:3000") is not a link.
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
