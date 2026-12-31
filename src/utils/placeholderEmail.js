/**
 * A trainer can be added by name only, but every stored trainer needs an address of its own.
 * Such a trainer gets a made-up one that nobody can own or receive (".invalid" is reserved for that).
 * No email or invitation goes to it (see lib/email/validators.js), and screens show it as no email.
 */
export function placeholderEmail(random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`) {
  return `no-email-${random}@no-email.invalid`;
}

/** Also true for the made-up addresses given earlier, on the reserved name example.com */
export function isPlaceholderEmail(email) {
  return typeof email === 'string' && /(\.invalid|@example\.com)$/i.test(email.trim());
}

/** The address to show or write to: an empty text when there is none, or only a made-up one */
export function knownEmail(email) {
  return isPlaceholderEmail(email) ? '' : email || '';
}
