/**
 * Pause for new sign-ups.
 *
 * While NEW_SIGNUPS_PAUSED is true:
 *   - the sign-up page shows a short notice instead of the form, and the
 *     sign-up API answers 503 before doing anything, also before it sends
 *     a code;
 *   - a signed-in person without an organisation sees the same notice on
 *     the onboarding page;
 *   - the onboarding API answers 503 before creating anything, for anyone.
 * Sign-in, invitations, and the onboarding page's payment step and return
 * from checkout for people who already have an organisation are not
 * affected. A platform admin who is signed in can try a sign-up with another
 * address of their own (isPausedFor in codeStep.js).
 *
 * To open sign-ups again, set NEW_SIGNUPS_PAUSED to false.
 */

export const NEW_SIGNUPS_PAUSED = true;

export const SIGNUPS_PAUSED_MESSAGE = 'New sign-ups are paused for a short while. Please try again later.';

/** The answer of a route while sign-ups are paused */
export function answerPaused(res) {
  res.setHeader('Retry-After', '3600');
  return res.status(503).json({ success: false, paused: true, error: SIGNUPS_PAUSED_MESSAGE });
}
