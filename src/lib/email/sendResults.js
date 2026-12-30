/**
 * What a failed send tells the person who sent it.
 * The email service's own words are for the email log only: they can describe our account with it.
 */
const OWN_TEXTS = ['INVALID_EMAIL', 'RATE_LIMIT_EXCEEDED']; // codes whose message this app writes itself

export function sendFailure(error) {
  if (OWN_TEXTS.includes(error?.code)) return { error: error.message };
  return { error: 'The email could not be sent. Try again in a few minutes.', providerMessage: error?.message || null };
}

/** The text for the email log */
export const logText = (result) => result.providerMessage || result.error || null;

/** The results as the browser gets them */
export const answerResults = (results) => results.map(({ providerMessage, ...result }) => result);
