import { ServiceUnavailableError, UnauthorizedError } from '../errors/index.js';
import { logFailure } from '../errors/errorLog.js';
import { buildClearSessionCookies } from './sessionIdentity.js';

/**
 * The account of the person who asks, from the sign-in service. When it is gone there, the session ends and the
 * answer is 401. Any other failure says nothing about the account: then the answer is "try again".
 */
export async function readOwnAccount(workos, userId, { req, res }) {
  try {
    return await workos.userManagement.getUser(userId);
  } catch (error) {
    if (error?.status === 404) {
      res.setHeader('Set-Cookie', buildClearSessionCookies());
      throw new UnauthorizedError('Your account no longer exists. Please sign in again.');
    }
    logFailure('The account could not be read:', error, req);
    throw new ServiceUnavailableError();
  }
}
