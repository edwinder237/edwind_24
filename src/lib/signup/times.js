/**
 * How long the last step of a sign-up or an onboarding may take, in milliseconds from its beginning. A
 * request can count on 15 seconds. The questions to the sign-in service end after 11 (signInService.js).
 */
export const TIMES = Object.freeze({
  lastStep: 8500, // no step starts later: what isn't done by then is for the next try
  answer: 13500, // the payment page isn't waited for any longer
});
