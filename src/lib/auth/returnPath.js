/**
 * Return path: where to send someone inside this app after sign-in or sign-out.
 *
 * A path taken from a request is used only if it stays on this site: it must
 * start with a single "/" and contain nothing a browser could read as another
 * host. Anything else falls back to a path the app chose.
 *
 * This module has no dependencies, so unit tests import it directly.
 */

const MAX_PATH_LENGTH = 2000;

// A backslash is read as "/" by browsers, and control characters or spaces can hide what follows.
const FORBIDDEN_CHARACTERS = /[\\\u0000-\u0020\u007f-\u009f]/;

/**
 * @param {unknown} value - A path supplied by the request
 * @returns {boolean} True if it is a path on this site
 */
export function isSafeReturnPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) {
    return false;
  }
  if (!value.startsWith('/') || value.startsWith('//')) {
    return false;
  }
  return !FORBIDDEN_CHARACTERS.test(value);
}

/**
 * @param {unknown} value - A path supplied by the request
 * @param {string} fallback - The path to use when the supplied one is not acceptable
 * @returns {string} A path on this site
 */
export function safeReturnPath(value, fallback) {
  return isSafeReturnPath(value) ? value : fallback;
}
