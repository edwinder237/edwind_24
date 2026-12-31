/**
 * The emails of a sign-up. They hold nothing that a visitor typed, or anybody could send a text of
 * their own through us, and no link that signs somebody in. Neither the code nor the address goes into
 * a log.
 */
import { createAntiCollapseHeaders } from '../email/helpers.js';
import { sendWithRetry } from '../email/rateLimiter.js';
import { EMAIL_SENDERS } from '../email/resendClient.js';
import { generateSignupAccountEmail, generateSignupCodeEmail } from '../email/templates/signup.js';
import { toAddress } from '../users/addresses.js';

const TIME_LIMIT = 6000;

/**
 * Emails a code, or without one that there is an account already.
 * @param {string} email
 * @param {string|null} code
 * @param {'sign-up'|'sign-in'} [where] - On which page the code is typed in
 * @returns {Promise<{ outcome: 'sent'|'refused'|'unavailable', reason?: string }>} `reason` only when
 *   the mail service said no, so that nothing was sent; without an answer it may have been
 */
export async function sendSignupMail(email, code, where) {
  let timer;
  try {
    const { error } = await Promise.race([
      sendWithRetry({
        from: EMAIL_SENDERS.default,
        to: [toAddress(email)], // as in the pass
        headers: createAntiCollapseHeaders('sign-up'),
        ...(code ? generateSignupCodeEmail(code, where) : generateSignupAccountEmail()),
      }, { maxRetries: 1 }),
      new Promise((_, reject) => { timer = setTimeout(reject, TIME_LIMIT, { name: 'no answer in time' }); }),
    ]);
    if (!error) return { outcome: 'sent' };
    throw error;
  } catch (error) {
    const status = Number(error?.statusCode) || 0;
    const reason = `${status || ''} ${error?.name || error?.code || 'unknown'}`.trim();
    console.error('An email of the sign-up could not be sent:', reason);
    return { outcome: status === 422 ? 'refused' : 'unavailable', ...(status >= 400 && status < 500 && { reason }) };
  } finally {
    clearTimeout(timer);
  }
}
