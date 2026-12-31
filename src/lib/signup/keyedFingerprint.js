import { createHmac, hkdfSync } from 'node:crypto';
import { resolveSessionSecret } from '../auth/sessionToken.js';

/**
 * A fingerprint of a text that nobody can work out, or compare with, without the key. Each purpose
 * has a key of its own, so one made for the limits is of no use for a code.
 *
 * @param {'limits'|'code'} purpose
 * @param {string} text
 */
export function keyedFingerprint(purpose, text) {
  const { secret } = resolveSessionSecret() ?? {};
  if (!secret) throw Object.assign(new Error('No key for a fingerprint'), { code: 'NO_KEY' });
  const key = Buffer.from(hkdfSync('sha256', secret, 'edbahn-signup', `${purpose}-v1`, 32));
  return createHmac('sha256', key).update(text).digest('base64url');
}
