/**
 * Putting text into HTML safely.
 *
 * Every value that comes from a record or from a request is escaped before it
 * goes into an email or a page. Pure functions with no imports, so the unit
 * tests read them directly.
 */

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };

/**
 * @param {unknown} value - Any value; null and undefined become an empty string
 * @returns {string} Text that is safe between tags and inside a quoted attribute
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, character => HTML_ESCAPES[character]);
}

/**
 * Escaped text with its line breaks kept as <br>.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtmlWithBreaks(value) {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

/**
 * A link that may go into an href or a src: http or https only.
 *
 * @param {unknown} value
 * @returns {string|null} The normalized address, or null when it is not an http(s) address
 */
export function safeHttpUrl(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 2000) return null;
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.href;
}

/**
 * A time zone name the date functions accept, or the fallback.
 *
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function safeTimeZone(value, fallback = 'UTC') {
  if (typeof value !== 'string' || !value.trim() || value.length > 64) return fallback;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return value.trim();
  } catch (error) {
    return fallback;
  }
}

/**
 * Text for a subject line: one line, trimmed, capped.
 *
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {string}
 */
export function oneLine(value, maxLength = 250) {
  return String(value ?? '')
    // line breaks, tabs and every other control character
    .replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * A link that writes to one address: nothing in it adds another one, a subject or a text.
 *
 * @param {unknown} email
 * @returns {string} Goes into an href through escapeHtml, like every other value
 */
export function mailtoLink(email) {
  return `mailto:${String(email ?? '').replace(/[\x00-\x20?&#%"'<>,;\\]/g, character => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`)}`;
}

/**
 * A value placed inside an email header such as Message-ID: letters, digits,
 * dot, dash and underscore only, capped.
 *
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {string}
 */
export function headerToken(value, maxLength = 64) {
  return String(value ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, maxLength);
}
