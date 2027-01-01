import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { appAddress } from '../../../lib/appAddress.js';
import { buildSignOutCookies } from '../../../lib/auth/sessionIdentity.js';
import { safeReturnPath } from '../../../lib/auth/returnPath.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { signInService } from '../../../lib/auth/signInService.js';

const DEFAULT_RETURN_PATH = '/auth/post-logout';

export default createHandler({
  scope: 'public',
  endsSession: true,
  // The browser itself comes here: whatever the address says, they are signed out and land on a page
  accepts: { GET: { onlyLogs: true, query: { returnTo: optional(text('The page to go to')) } } },
  GET: async (req, res) => {
    try {
      // Set by the session check from the verified session
      const sessionId = req.cookies.workos_session_id;
      // Only a path on this site is accepted as the place to land afterwards
      const returnPath = safeReturnPath(req.query.returnTo, DEFAULT_RETURN_PATH);
      const baseUrl = appAddress();
      const returnTo = `${baseUrl}${returnPath}`;

      res.setHeader('Set-Cookie', buildSignOutCookies());

      if (sessionId) {
        const logoutUrl = signInService().userManagement.getLogoutUrl({
          sessionId: sessionId,
          returnTo: returnTo
        });
        res.redirect(302, logoutUrl);
      } else {
        res.redirect(302, returnPath);
      }
    } catch (error) {
      logFailure('Logout error:', error, req);
      res.setHeader('Set-Cookie', buildSignOutCookies());
      res.redirect(302, DEFAULT_RETURN_PATH);
    }
  }
});
