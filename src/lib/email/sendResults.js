/**
 * What a failed send tells the person who sent it.
 * The email service's own words are for the email log only: they can describe our account with it.
 */
const OWN_TEXTS = ['INVALID_EMAIL', 'RATE_LIMIT_EXCEEDED']; // codes whose message this app writes itself
const TRY_AGAIN = 'The email could not be sent. Try again in a few minutes.';
const CHECK_FIRST = 'The email could not be sent. Check the address. If it is right, ask your administrator.';
const LASTING = [400, 401, 403, 404, 405, 422]; // the service's refusals that stay the same on a second try

export function sendFailure(error) {
  if (OWN_TEXTS.includes(error?.code)) return { error: error.message };
  return { error: LASTING.includes(error?.statusCode) ? CHECK_FIRST : TRY_AGAIN, providerMessage: error?.message || null };
}

/** For a send that broke off with an error: a line in the server's log, without the message, which can hold an address */
export function sendStopped(error) {
  console.error('An email was not sent:', error?.name || 'error', error?.code || 'no code');
  return sendFailure();
}

/** The text for the email log */
export const logText = (result) => result.providerMessage || result.error || null;

/** The results as the browser gets them */
export const answerResults = (results) => results.map(({ providerMessage, ...result }) => result);
