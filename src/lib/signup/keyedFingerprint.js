import { createHmac } from 'node:crypto';
import { keyFor } from '../auth/sessionKeys.js';

/**
 * A fingerprint of a text that nobody can work out, or compare with, without the key. Each purpose
 * has a key of its own, so one made for the limits is of no use for a code.
 *
 * @param {'limits'|'code'} purpose
 * @param {string} text
 */
export function keyedFingerprint(purpose, text) {
  const key = keyFor(purpose);
  if (!key) throw Object.assign(new Error('No key for a fingerprint'), { code: 'NO_KEY' });
  return createHmac('sha256', key).update(text).digest('base64url');
}
