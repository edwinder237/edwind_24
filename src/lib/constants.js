/**
 * Fixed values the app uses in more than one place, written once.
 *
 * Plain values only, no secrets: this file is read by server code and by
 * screens. A value that may differ between hosts belongs in an environment
 * variable instead; these can become one later without touching their callers.
 * tests/unit/constants.test.mjs keeps them out of every other file.
 */

/** The file storage bucket. */
export const STORAGE_BUCKET = 'edwindblobs';

/** The public address that serves the storage bucket's files (logos and images). */
export const STORAGE_PUBLIC_BASE = 'https://pub-34f9e757e51b451ea7060249e757957c.r2.dev';

/**
 * The storage account's own address.
 * @param {string|undefined} accountId - The storage account's id, from the environment
 */
export function storageEndpoint(accountId) {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

/**
 * The storage bucket's own address for an account.
 * @param {string|undefined} accountId - The storage account's id, from the environment
 */
export function storageBucketAddress(accountId) {
  return `${storageEndpoint(accountId)}/${STORAGE_BUCKET}`;
}

/**
 * Where the storage provider's API keeps the bucket. A file is at `/objects/<name>` in it.
 * @param {string|undefined} accountId - The storage account's id, from the environment
 */
export function storageApiAddress(accountId) {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${STORAGE_BUCKET}`;
}

/** The Google AI model that writes the summaries. Google retires models: a new one is set here. */
export const AI_MODEL = 'gemini-2.5-flash-lite';

/** The working hours and time zone of a project for which nobody chose any. The database has the same ones. */
export const NEW_PROJECT_SETTINGS = Object.freeze({
  startOfDayTime: '09:00',
  endOfDayTime: '17:00',
  lunchTime: '12:00-13:00',
  timezone: 'UTC',
  workingDays: Object.freeze(['monday', 'tuesday', 'wednesday', 'thursday', 'friday'])
});

/** The time zone the trainer schedule uses when none is given. */
export const DEFAULT_TIME_ZONE = 'America/Edmonton';

/** The senders of the app's emails, when the environment names no others. */
export const DEFAULT_SENDER = 'admin@email.edbahn.app';
export const DEFAULT_SECURITY_SENDER = 'security@email.edbahn.app';

/** Google's service for places: address search, details and photos. */
export const PLACES_API = 'https://maps.googleapis.com/maps/api/place';

/** The address people write to for help, on every screen and in every email. No email is sent from it. */
export const SUPPORT_EMAIL = 'support@edbahn.app';
