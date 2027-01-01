/**
 * GET /api/calendar-integrations/google/connect
 *
 * Initiates Google Calendar OAuth flow.
 * Redirects the browser to Google's consent screen.
 */

import { createHandler } from '../../../../lib/api/createHandler';
import { optional, text } from '../../../../lib/api/accepts.js';
import { getAuthUrl } from '../../../../lib/calendar/googleCalendarService';
import { encrypt } from '../../../../lib/calendar/encryption';
import { startConnect, appendCookie, DEFAULT_RETURN_PATH } from '../../../../lib/calendar/connectState';
import prisma from '../../../../lib/prisma';
import { NotFoundError } from '../../../../lib/errors/index.js';
import { logFailure } from '../../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'auth',
  accepts: { GET: { query: { returnUrl: optional(text('The page to come back to')) } } },
  GET: async (req, res) => {
    try {
      // Resolve WorkOS user ID to database User ID
      const user = await prisma.user.findUnique({
        where: { workos_user_id: req.orgContext.userId },
        select: { id: true },
      });
      if (!user) {
        throw new NotFoundError('User not found');
      }

      // Encrypted state for the provider, plus a cookie that ties the return to this browser
      const { state, cookie } = startConnect({ provider: 'google', userId: user.id, returnUrl: req.query.returnUrl, encrypt });

      const authUrl = getAuthUrl(state);
      appendCookie(res, cookie);
      res.redirect(authUrl);
    } catch (error) {
      logFailure('[GOOGLE_CALENDAR] Connect error:', error, req);
      // The browser itself came here, not a screen: back to the page, as when the connection fails later
      res.redirect(`${DEFAULT_RETURN_PATH}?error=google_failed`);
    }
  }
});
