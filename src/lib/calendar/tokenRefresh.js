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
 * The "please reconnect" message stored for an integration. It keeps the
 * error code, so hasAuthError recognises it later.
 * @param {string} provider
 * @param {string} code - One of AUTH_ERRORS
 * @returns {string}
 */
export function reconnectMessage(provider, code) {
  return `${provider} authorization expired (${code}). Please reconnect your calendar.`;
}

/**
 * Records a failed sync on its integration.
 * - Not an auth error: the fixed message (users see this text).
 * - An auth error the token refresh already recorded: nothing more.
 * - An auth error from the calendar call itself: "please reconnect", on the
 *   same condition as the refresh (the stored refresh token unchanged).
 *
 * @param {Object} integration - calendar_integrations record (updated in memory)
 * @param {unknown} error
 * @param {Object} deps
 * @param {(id: number, message: string) => Promise<void>} deps.storeError
 * @param {(id: number, previousEncryptedRefreshToken: string|null, message: string) => Promise<void>} deps.markAuthError
 */
export async function recordSyncFailure(integration, error, { storeError, markAuthError }) {
  const message = error?.message || String(error);
  const code = authErrorCode(message);
  if (!code) {
    await storeError(integration.id, GENERIC_SYNC_ERROR);
    return;
  }
  if (hasAuthError(integration)) {
    return;
  }
  const reconnect = reconnectMessage(integration.provider, code);
  integration.lastSyncError = reconnect;
  await markAuthError(integration.id, integration.refreshToken, reconnect);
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
      const message = reconnectMessage(integration.provider, code);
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
