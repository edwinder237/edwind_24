/**
 * Text placed inside a calendar (ICS) file. No imports, so unit tests load it directly.
 */

/**
 * Escape special characters for ICS format
 * @param {string} str - String to escape
 * @returns {string} Escaped string
 */
export function escapeIcal(str) {
  if (!str) return '';
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n|\u0085|\u2028|\u2029/g, '\\n')
    // any other control character has no place in calendar text
    .replace(/[\x00-\x1f\x7f]/g, ' ');
}

/**
 * A name for a CN parameter: one line, in quotes. A quoted value cannot
 * contain a quote, and its ; : and , no longer end the parameter.
 * @param {string} name
 * @returns {string}
 */
export function quoteIcalName(name) {
  const text = String(name ?? '')
    .replace(/[\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/ {2,}/g, ' ')
    .trim();
  return `"${text}"`;
}

/**
 * An address for a mailto: value: nothing that could start a new line or property.
 * @param {string} email
 * @returns {string}
 */
export function icalAddress(email) {
  return String(email ?? '').replace(/[\s\x00-\x1f\x7f\u0085;,:"<>]+/g, '');
}
