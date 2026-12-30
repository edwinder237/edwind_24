/**
 * Calendar token refresh
 *
 * Returns a valid access token for a calendar integration, refreshing it when
 * it is about to expire. Kept free of database and provider imports: the
 * caller passes them in, so the logic can be tested on its own.
 *
 * Rules:
 * - Tokens are only ever handled decrypted in memory; nothing here logs them
 *   or puts them in an error message.
 * - A refused refresh (an auth error) marks the integration "please reconnect"
 *   with the error code in the message, so later syncs skip it instead of
 *   retrying on every sync.
 * - The new tokens are saved only if the stored refresh token is still the one
 *   that was used. If another sync refreshed first, its rotated refresh token
 *   is kept rather than overwritten.
 */

/** Auth errors that mean the integration needs to be reconnected */
export const AUTH_ERRORS = ['invalid_grant', 'invalid_client', 'unauthorized_client', 'access_denied', 'interaction_required'];

/** Stored (and shown) for a failed sync that is not an auth error */
export const GENERIC_SYNC_ERROR = 'The last sync did not complete. It will be tried again.';

/**
 * What to store as an integration's lastSyncError after a failed sync, or
 * null to store nothing.
 *
 * Auth errors return null: getValidAccessToken has already recorded "please
 * reconnect", and only if the stored refresh token was still the one refused.
 * Writing it again here would undo that condition.
 * Anything else (a database or network error) becomes a fixed message,
 * because users see this text.
 *
 * @param {unknown} error
 * @returns {string|null}
 */
export function syncErrorToStore(error) {
  const message = error?.message || String(error);
  return authErrorCode(message) ? null : GENERIC_SYNC_ERROR;
}

/** Refresh when the access token expires within this many milliseconds */
const EXPIRY_BUFFER_MS = 5 * 60 * 1000;

/**
 * The auth error code a message contains, or null
 * @param {string} message
 * @returns {string|null}
 */
export function authErrorCode(message) {
  if (!message) return null;
  return AUTH_ERRORS.find(code => message.includes(code)) || null;
}

/**
 * Check if an integration has a known auth error that requires reconnection
 * @param {Object} integration - calendar_integrations record
 * @returns {boolean}
 */
export function hasAuthError(integration) {
  return authErrorCode(integration?.lastSyncError) !== null;
}

/**
 * Get a valid access token for an integration, refreshing if expired.
 * Updates the integration object in memory, so a loop over many events
 * refreshes once.
 *
 * @param {Object} integration - calendar_integrations record (tokens encrypted)
 * @param {Object} deps
 * @param {(text: string) => string} deps.encrypt
 * @param {(text: string) => string} deps.decrypt
 * @param {(provider: string, refreshToken: string) => Promise<{access_token: string, refresh_token?: string, expiry_date: number}>} deps.refresh
 * @param {(id: number, previousEncryptedRefreshToken: string, data: Object) => Promise<boolean>} deps.saveIfUnchanged
 *   Saves data only if the stored refresh token still equals previousEncryptedRefreshToken; returns whether it saved
 * @param {(id: number, previousEncryptedRefreshToken: string, message: string) => Promise<void>} deps.markAuthError
 *   Marks "please reconnect" only if the stored refresh token is still the one that was refused
 * @param {() => number} [deps.now]
 * @returns {Promise<string>} Valid access token
 */
export async function getValidAccessToken(integration, deps) {
  const { encrypt, decrypt, refresh, saveIfUnchanged, markAuthError, now = Date.now } = deps;

  const isExpired =
    integration.tokenExpiresAt &&
    new Date(integration.tokenExpiresAt).getTime() < now() + EXPIRY_BUFFER_MS;

  if (!isExpired) {
    return decrypt(integration.accessToken);
  }

  if (!integration.refreshToken) {
    throw new Error(`${integration.provider} access token expired and no refresh token available. Please reconnect.`);
  }

  let newTokens;
  try {
    newTokens = await refresh(integration.provider, decrypt(integration.refreshToken));
  } catch (error) {
    const code = authErrorCode(error?.message || String(error));
    if (code) {
      const message = `${integration.provider} authorization expired (${code}). Please reconnect your calendar.`;
      integration.lastSyncError = message;
      await markAuthError(integration.id, integration.refreshToken, message);
      throw new Error(message);
    }
    throw error;
  }

  const data = {
    accessToken: encrypt(newTokens.access_token),
    ...(newTokens.refresh_token && { refreshToken: encrypt(newTokens.refresh_token) }),
    tokenExpiresAt: new Date(newTokens.expiry_date),
  };

  const saved = await saveIfUnchanged(integration.id, integration.refreshToken, data);

  // Keep using the new access token in this run either way. Only take the new
  // refresh token into memory if it was saved: otherwise the stored one (from
  // the sync that refreshed first) stays the one in use.
  Object.assign(
    integration,
    saved ? data : { accessToken: data.accessToken, tokenExpiresAt: data.tokenExpiresAt }
  );

  return newTokens.access_token;
}
