/**
 * Platform admins: the accounts that may open the owner console
 * (the pages under /internal and the routes under /api/internal).
 *
 * Who is a platform admin is a list kept in a host setting, not a role.
 * A role inside an organisation, whatever its name, never opens the console.
 * The list holds account ids (the identity provider's user ids), separated by
 * commas or spaces. With no list, or an empty one, nobody is a platform admin.
 *
 * This module reads only the environment it is given, so unit tests import
 * it directly.
 */

import { buildClearSessionCookies, getVerifiedUserId } from './sessionIdentity.js';
import { whyEnded } from './signIns.js';
import { logFailure } from '../errors/errorLog.js';

/** Name of the host setting that holds the list. */
export const PLATFORM_ADMIN_LIST_ENV = 'PLATFORM_ADMIN_USER_IDS';

// An account id as the identity provider writes it: "user_" then letters and digits.
const ACCOUNT_ID_PATTERN = /^user_[A-Za-z0-9]{10,64}$/;

/**
 * @param {unknown} value
 * @returns {boolean} True if the value has the shape of an account id
 */
export function isAccountId(value) {
  return typeof value === 'string' && ACCOUNT_ID_PATTERN.test(value);
}

/**
 * Reads the list from the text of the host setting.
 * Entries that are not account ids are left out and counted.
 *
 * @param {unknown} value - The setting's text
 * @returns {{ids: string[], ignored: number}}
 */
export function parsePlatformAdminList(value) {
  const ids = [];
  let ignored = 0;

  if (typeof value !== 'string') {
    return { ids, ignored };
  }

  for (const entry of value.split(/[\s,]+/)) {
    if (entry === '') {
      continue;
    }
    if (!isAccountId(entry)) {
      ignored += 1;
      continue;
    }
    if (!ids.includes(entry)) {
      ids.push(entry);
    }
  }

  return { ids, ignored };
}

/**
 * @param {unknown} userId - A verified account id
 * @param {Object} [env] - Environment variables
 * @returns {boolean} True only if the id is on the platform admin list
 */
export function isPlatformAdmin(userId, env = process.env) {
  if (!isAccountId(userId)) {
    return false;
  }
  return parsePlatformAdminList(env[PLATFORM_ADMIN_LIST_ENV]).ids.includes(userId);
}

/**
 * True when a request asks to switch an account off: any value for its active
 * state other than leaving it alone (undefined) or switching it on (true).
 * Used where an account must not be switched off, so that an odd value never
 * slips past as "not a deactivation".
 *
 * @param {unknown} requestedActiveState - The `isActive` value a request carries
 * @returns {boolean}
 */
export function asksToDeactivate(requestedActiveState) {
  return requestedActiveState !== undefined && requestedActiveState !== true;
}

/**
 * One line for the log saying how many accounts are on the list, never which.
 *
 * @param {Object} [env] - Environment variables
 * @returns {string}
 */
export function describePlatformAdminList(env = process.env) {
  const { ids, ignored } = parsePlatformAdminList(env[PLATFORM_ADMIN_LIST_ENV]);
  const skipped = ignored > 0 ? `, ${ignored} entr${ignored === 1 ? 'y' : 'ies'} left out (not an account id)` : '';
  return `[platform] ${ids.length} account${ids.length === 1 ? '' : 's'} on the platform admin list${skipped}`;
}

let listDescribed = false;

/**
 * Builds the wrapper that lets only platform admins through to a route.
 *
 * The caller must hold a verified session, be on the list, and have an active
 * account here. Everything else is refused before the route code runs.
 *
 * @param {Object} deps
 * @param {(userId: string) => Promise<{id: string, isActive: boolean, info: Object, organizations: Array}|null>} deps.findAccount - Looks the account up, with the organizations they belong to
 * @param {(sessionId: string) => Promise<boolean>} [deps.endAtService] - Ends a session at the sign-in service
 * @param {Object} [deps.env] - Environment variables (for tests)
 * @returns {(handler: Function) => Function}
 */
export function createPlatformScope({ findAccount, endAtService = async () => true, env = process.env }) {
  if (typeof findAccount !== 'function') {
    throw new Error('createPlatformScope needs a findAccount function');
  }

  return function withPlatformScope(handler) {
    return async (req, res) => {
      if (!listDescribed && env === process.env) {
        listDescribed = true;
        console.info(describePlatformAdminList(env));
      }

      const userId = getVerifiedUserId(req);
      if (!userId) {
        if (req.overSession) {
          if (req.overSession.sessionId) await endAtService(req.overSession.sessionId);
          res.setHeader('Set-Cookie', buildClearSessionCookies());
        }
        return res.status(401).json({ error: 'Not authenticated', code: 'UNAUTHORIZED' });
      }

      if (!isPlatformAdmin(userId, env)) {
        return res.status(403).json({ error: 'Owner access required', code: 'PLATFORM_ADMIN_REQUIRED' });
      }

      let account;
      try {
        account = await findAccount(userId);
      } catch (error) {
        logFailure('[platform] Account lookup failed:', error, req);
        return res.status(503).json({ error: 'Service temporarily unavailable', code: 'SERVICE_UNAVAILABLE' });
      }

      if (!account || account.isActive !== true) {
        return res.status(403).json({ error: 'Owner access required', code: 'PLATFORM_ADMIN_REQUIRED' });
      }

      const ended = whyEnded(req.auth, account, account.organizations);
      if (ended) {
        if (ended === 'time' && req.auth.sessionId) await endAtService(req.auth.sessionId);
        res.setHeader('Set-Cookie', buildClearSessionCookies());
        return res.status(401).json({ error: 'You were signed out. Please sign in again.', code: 'UNAUTHORIZED' });
      }

      req.platformAdmin = { userId, accountId: account.id };
      return handler(req, res);
    };
  };
}
