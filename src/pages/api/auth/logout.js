import { WorkOS } from '@workos-inc/node';
import { createHandler } from '../../../lib/api/createHandler';
import { appAddress } from '../../../lib/appAddress.js';
import { buildClearSessionCookies } from '../../../lib/auth/sessionIdentity.js';
import { safeReturnPath } from '../../../lib/auth/returnPath.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

const DEFAULT_RETURN_PATH = '/auth/post-logout';

export default createHandler({
  scope: 'public',
  endsSession: true,
  GET: async (req, res) => {
    try {
      // Set by the session check from the verified session
      const sessionId = req.cookies.workos_session_id;
      // Only a path on this site is accepted as the place to land afterwards
      const returnPath = safeReturnPath(req.query.returnTo, DEFAULT_RETURN_PATH);
      const baseUrl = appAddress();
      const returnTo = `${baseUrl}${returnPath}`;

      res.setHeader('Set-Cookie', buildClearSessionCookies());

      if (sessionId) {
        const logoutUrl = workos.userManagement.getLogoutUrl({
          sessionId: sessionId,
          returnTo: returnTo
        });
        res.redirect(302, logoutUrl);
      } else {
        res.redirect(302, returnPath);
      }
    } catch (error) {
      logFailure('Logout error:', error, req);
      res.setHeader('Set-Cookie', buildClearSessionCookies());
      res.redirect(302, DEFAULT_RETURN_PATH);
    }
  }
});
