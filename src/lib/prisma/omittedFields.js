/**
 * Fields the shared client leaves out of every result, per model, at any depth. No screen reads
 * them. Code that needs one asks for it by name in a `select`. Writing them works as before, and
 * scripts with a client of their own (such as the backup) still read everything.
 */
export const OMITTED_FIELDS = Object.freeze({
  participants: Object.freeze({ credentials: true, profilePrefs: true })
});
