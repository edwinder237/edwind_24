/**
 * Microsoft Calendar Service
 *
 * Handles OAuth 2.0 flow and CRUD operations for Microsoft Outlook Calendar events.
 * Uses MSAL Node for auth and Microsoft Graph Client for API calls.
 */

import * as msal from '@azure/msal-node';
import { Client } from '@microsoft/microsoft-graph-client';

const TENANT_ID = process.env.MICROSOFT_CALENDAR_TENANT_ID || 'common';
const CLIENT_ID = process.env.MICROSOFT_CALENDAR_CLIENT_ID;
const CLIENT_SECRET = process.env.MICROSOFT_CALENDAR_CLIENT_SECRET;
const REDIRECT_URI = process.env.MICROSOFT_CALENDAR_REDIRECT_URI;

const SCOPES = ['Calendars.ReadWrite', 'User.Read', 'offline_access'];

/** Give up on a token request after this long */
const TOKEN_REQUEST_TIMEOUT_MS = 10 * 1000;

/**
 * Get the MSAL confidential client application
 * @returns {msal.ConfidentialClientApplication}
 */
function getMsalClient() {
  return new msal.ConfidentialClientApplication({
    auth: {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      authority: `https://login.microsoftonline.com/${TENANT_ID}`,
    },
  });
}

/**
 * Generate the Microsoft OAuth consent URL
 * @param {string} state - Encrypted state parameter (userId + nonce)
 * @returns {Promise<string>} Authorization URL
 */
export async function getAuthUrl(state) {
  const msalClient = getMsalClient();
  const authUrl = await msalClient.getAuthCodeUrl({
    scopes: SCOPES,
    redirectUri: REDIRECT_URI,
    state,
    prompt: 'consent',
  });
  return authUrl;
}

/**
 * POST to the Microsoft identity token endpoint.
 * Errors carry only the OAuth error code (e.g. invalid_grant), never a token.
 * @param {Object} params - Form fields for the token request
 * @returns {Promise<Object>} The token response
 */
async function requestToken(params) {
  const response = await fetch(`https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      scope: SCOPES.join(' '),
      ...params,
    }).toString(),
  });

  let data = {};
  try {
    data = await response.json();
  } catch {
    // Non-JSON error body: fall back to the status code
  }

  if (!response.ok) {
    throw new Error(`Microsoft token request failed: ${data.error || `HTTP ${response.status}`}`);
  }
  return data;
}

/**
 * A stored "refresh token" that is really an ID token (a JWT). Connections
 * made before refresh tokens were stored hold one; Microsoft will refuse it.
 * Real Microsoft refresh tokens are opaque, never a three-part JWT.
 * @param {string} token
 * @returns {boolean}
 */
export function isIdTokenNotRefreshToken(token) {
  return /^eyJ[\w-]*\.[\w-]*\.[\w-]*$/.test(token || '');
}

/**
 * Exchange authorization code for tokens, including the refresh token
 * (granted by the offline_access scope requested in getAuthUrl).
 * @param {string} code - Authorization code from Microsoft callback
 * @returns {Promise<{access_token: string, refresh_token: string, expiry_date: number, email: string}>}
 */
export async function exchangeCodeForTokens(code) {
  const data = await requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
  });

  if (!data.refresh_token) {
    // Without it the connection would stop working once the access token expires
    throw new Error('Microsoft did not return a refresh token (offline access not granted)');
  }

  // Get user email from the Graph API
  const client = getGraphClient(data.access_token);
  const me = await client.api('/me').select('mail,userPrincipalName').get();

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expiry_date: Date.now() + data.expires_in * 1000,
    email: me.mail || me.userPrincipalName,
  };
}

/**
 * Refresh an expired access token with the stored refresh token.
 * Microsoft may rotate the refresh token: the new one is returned when it does.
 * @param {string} refreshToken - The stored refresh token
 * @returns {Promise<{access_token: string, refresh_token: string, expiry_date: number}>}
 */
export async function refreshAccessToken(refreshToken) {
  if (isIdTokenNotRefreshToken(refreshToken)) {
    // Connected before the fix: needs a reconnect, without calling Microsoft
    throw new Error('Microsoft token refresh failed: invalid_grant (stored token cannot refresh)');
  }

  const data = await requestToken({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || refreshToken,
    expiry_date: Date.now() + data.expires_in * 1000,
  };
}

/**
 * Create an event on Microsoft Calendar
 * @param {string} accessToken - Valid access token
 * @param {Object} eventData - Microsoft Graph event resource
 * @returns {Promise<{id: string, webLink: string}>}
 */
export async function createEvent(accessToken, eventData) {
  const client = getGraphClient(accessToken);
  const response = await client.api('/me/events').post(eventData);
  return { id: response.id, webLink: response.webLink };
}

/**
 * Update an existing event on Microsoft Calendar
 * @param {string} accessToken - Valid access token
 * @param {string} externalEventId - Microsoft Graph event ID
 * @param {Object} eventData - Updated event resource
 * @returns {Promise<{id: string}>}
 */
export async function updateEvent(accessToken, externalEventId, eventData) {
  const client = getGraphClient(accessToken);
  const response = await client.api(`/me/events/${externalEventId}`).patch(eventData);
  return { id: response.id };
}

/**
 * Delete an event from Microsoft Calendar
 * @param {string} accessToken - Valid access token
 * @param {string} externalEventId - Microsoft Graph event ID
 */
export async function deleteEvent(accessToken, externalEventId) {
  const client = getGraphClient(accessToken);
  try {
    await client.api(`/me/events/${externalEventId}`).delete();
  } catch (error) {
    // 404 = already deleted, which is fine
    if (error.statusCode === 404) {
      return;
    }
    throw error;
  }
}

/**
 * Create an authenticated Microsoft Graph client
 * @param {string} accessToken - Valid access token
 * @returns {Client} Microsoft Graph client
 */
function getGraphClient(accessToken) {
  return Client.init({
    authProvider: (done) => {
      done(null, accessToken);
    },
  });
}
