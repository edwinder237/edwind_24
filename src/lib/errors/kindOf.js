/**
 * What kind of error this is, for a log: the error's own name first (what the code that made it called it:
 * "PrismaClientKnownRequestError", "NothingKnownError"), then the name a library keeps elsewhere (Stripe's in
 * `type`, "StripeConnectionError"; the Google client's mark, "GaxiosError"), then its class's name. A production
 * build shortens class names ("a", "g"), but not a name an error sets for itself. Only a name that looks like one
 * (letters, digits, _ and $, at most 80) is taken, so nothing of a message can slip in by it.
 * Logs only: code that decides what to do decides by instanceof, a code, or a name the error sets itself
 * (tests/unit/noDecisionByClassName.test.mjs).
 */
const NAME = /^[A-Za-z_$][\w$]{0,79}$/;
/** Stripe names its errors in `type` ("StripeCardError") and never sets `name` */
const TYPE_NAME = /^[A-Z][A-Za-z0-9]{0,74}Error$/;
/** The mark the Google client (gaxios) puts on each of its errors, which set no name either */
const GAXIOS = Symbol.for('gaxios-gaxios-error');

export function kindOf(error, fallback = 'unknown') {
  if (!error || typeof error !== 'object') return typeof error;
  try {
    const own = error.name;
    if (typeof own === 'string' && own !== 'Error' && NAME.test(own)) return own;
    if (typeof error.type === 'string' && TYPE_NAME.test(error.type)) return error.type;
    if (GAXIOS in error) return 'GaxiosError';
    const made = error.constructor?.name;
    if (typeof made === 'string' && NAME.test(made)) return made;
  } catch { /* what is known is enough */ }
  return fallback;
}
