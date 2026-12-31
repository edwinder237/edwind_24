/**
 * Email Validation Utilities
 *
 * Provides consistent email validation across all email operations
 */

import { isPlaceholderEmail } from '../../utils/placeholderEmail.js';
import { oneLine } from './safeHtml.js';

/**
 * Basic email regex pattern for validation
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate a single email address. A made-up address, for a person without one, is not valid:
 * nothing is ever sent to it.
 * @param {string} email - The email address to validate
 * @returns {boolean} True if valid, false otherwise
 */
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  return EMAIL_REGEX.test(trimmed) && !isPlaceholderEmail(trimmed);
}

/**
 * Clean and normalize an email address
 * @param {string} email - The email address to clean
 * @returns {string|null} Cleaned email or null if invalid
 */
export function cleanEmail(email) {
  if (!isValidEmail(email)) return null;
  return email.trim().toLowerCase();
}

/**
 * Validate and filter a list of emails
 * @param {string[]} emails - Array of email addresses
 * @returns {{ valid: string[], invalid: string[] }} Object with valid and invalid emails
 */
export function validateEmailList(emails) {
  if (!Array.isArray(emails)) {
    return { valid: [], invalid: [] };
  }

  const valid = [];
  const invalid = [];

  for (const email of emails) {
    if (isValidEmail(email)) {
      valid.push(cleanEmail(email));
    } else {
      invalid.push(email || '(empty)');
    }
  }

  return { valid, invalid };
}

/**
 * Validate recipient data for sending emails
 * Returns validated recipients and a list of skipped ones
 *
 * @param {Array} recipients - Array of recipient objects with email property
 * @param {string} emailField - The field name containing the email (default: 'email')
 * @returns {{ valid: Array, invalid: Array }} Validated and invalid recipients
 */
export function validateRecipients(recipients, emailField = 'email') {
  if (!Array.isArray(recipients)) {
    return { valid: [], invalid: [] };
  }

  const valid = [];
  const invalid = [];

  for (const recipient of recipients) {
    const email = recipient?.[emailField];

    if (isValidEmail(email)) {
      valid.push({
        ...recipient,
        [emailField]: cleanEmail(email)
      });
    } else {
      invalid.push({
        ...recipient,
        reason: email ? 'Invalid email format' : 'Missing email'
      });
    }
  }

  return { valid, invalid };
}

// One ordinary address: no spaces, quotes, name or list
const PLAIN_ADDRESS = /^(?=[^@]{1,64}@)[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/i;

/**
 * The address an answer to a mail goes to.
 * @param {unknown} email
 * @returns {string|undefined} Nothing when it isn't one ordinary address: the mail then goes without it
 */
export function replyAddress(email) {
  return isValidEmail(email) && email.length <= 254 && PLAIN_ADDRESS.test(email) ? email : undefined;
}

/** The most characters in each field of the contact form */
export const CONTACT_FIELDS = Object.freeze({ name: 100, email: 254, company: 150, subject: 150, message: 2000 });

/**
 * What somebody typed in the contact form: trimmed text, and all but the message on one line.
 * @param {unknown} body - The request's body
 * @returns {{ data: Object, errors: string[] }} `errors`: a sentence for each thing that is wrong
 */
export function readContactForm(body) {
  const data = {};
  const errors = [];

  for (const [field, most] of Object.entries(CONTACT_FIELDS)) {
    const value = body?.[field] ?? '';
    const label = field[0].toUpperCase() + field.slice(1);
    data[field] = typeof value !== 'string' ? '' : field === 'message' ? value.trim() : oneLine(value, Infinity);
    if (typeof value !== 'string') errors.push(`${label} must be text`);
    if (data[field].length > most) errors.push(`${label} must be at most ${most} characters`);
  }
  data.email = data.email.toLowerCase();

  if (data.name.length < 2) errors.push('Name must be at least 2 characters');
  // One address, without a name or a second one next to it
  if (!isValidEmail(data.email) || /[,;:<>()[\]\\"]/.test(data.email)) errors.push('Please provide a valid email address');
  if (data.message.length < 10) errors.push('Message must be at least 10 characters');

  return { data, errors };
}
