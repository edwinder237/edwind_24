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

/** The time zone the trainer schedule uses when none is given. */
export const DEFAULT_TIME_ZONE = 'America/Edmonton';

/**
 * Support addresses shown to people. The app shows two today; which one is
 * right is the owner's question, so each keeps its value where it is shown.
 */
export const SUPPORT_EMAIL_EDBAHN = 'support@edbahn.app'; // the page for an inactive subscription
export const SUPPORT_EMAIL_EDWIND = 'support@edwind.com'; // the sign-up and onboarding screens
