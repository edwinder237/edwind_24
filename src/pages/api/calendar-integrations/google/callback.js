import { createHandler } from '../../../../lib/api/createHandler';
import { LONG, optional, text } from '../../../../lib/api/accepts.js';
import { exchangeCodeForTokens } from '../../../../lib/calendar/googleCalendarService';
import { storeIntegration } from '../../../../lib/calendar/calendarSyncService';
import { decrypt } from '../../../../lib/calendar/encryption';
import {
  verifyConnectReturn,
  buildClearConnectCookie,
  appendCookie,
  withQuery,
  DEFAULT_RETURN_PATH,
} from '../../../../lib/calendar/connectState';
import { logFailure } from '../../../../lib/errors/errorLog.js';

/** What Google sends back. Only logged: whoever comes here is on the way back to their page, and gets there whatever comes along */
const RETURNED = {
  code: optional(text('The code', { max: LONG })),
  state: optional(text('The state', { max: LONG })),
  error: optional(text('The error')),
};

export default createHandler({
  scope: 'public',
  accepts: { GET: { onlyLogs: true, query: RETURNED } },
  GET: async (req, res) => {
    const { code, state, error: oauthError } = req.query;

    // One use only: forget the started connection whatever happens next
    appendCookie(res, buildClearConnectCookie('google'));

    if (oauthError) {
      return res.redirect(`${DEFAULT_RETURN_PATH}?error=google_denied`);
    }

    if (!code || !state) {
      return res.redirect(`${DEFAULT_RETURN_PATH}?error=missing_params`);
    }

    // The state must be ours, recent, and started in this same browser
    const checked = verifyConnectReturn({ provider: 'google', state, cookieHeader: req.headers.cookie, decrypt });
    if (!checked.ok) {
      return res.redirect(`${DEFAULT_RETURN_PATH}?error=${checked.error}`);
    }

    try {
      const tokens = await exchangeCodeForTokens(code);
      await storeIntegration(checked.userId, 'google', tokens);

      res.redirect(withQuery(checked.returnPath, 'success', 'google_connected'));
    } catch (error) {
      logFailure('[GOOGLE_CALENDAR] Callback error:', error, req);
      res.redirect(`${DEFAULT_RETURN_PATH}?error=google_failed`);
    }
  }
});
