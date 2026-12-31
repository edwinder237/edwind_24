/**
 * GET /api/calendar-integrations/google/connect
 *
 * Initiates Google Calendar OAuth flow.
 * Redirects the browser to Google's consent screen.
 */

import { createHandler } from '../../../../lib/api/createHandler';
import { getAuthUrl } from '../../../../lib/calendar/googleCalendarService';
import { encrypt } from '../../../../lib/calendar/encryption';
import { startConnect, appendCookie } from '../../../../lib/calendar/connectState';
import prisma from '../../../../lib/prisma';
import { logFailure } from '../../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'auth',
  GET: async (req, res) => {
    const workosUserId = req.orgContext?.userId;
    if (!workosUserId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      // Resolve WorkOS user ID to database User ID
      const user = await prisma.user.findUnique({
        where: { workos_user_id: workosUserId },
        select: { id: true },
      });
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      // Encrypted state for the provider, plus a cookie that ties the return to this browser
      const { state, cookie } = startConnect({ provider: 'google', userId: user.id, returnUrl: req.query.returnUrl, encrypt });

      const authUrl = getAuthUrl(state);
      appendCookie(res, cookie);
      res.redirect(authUrl);
    } catch (error) {
      logFailure('[GOOGLE_CALENDAR] Connect error:', error, req);
      res.status(500).json({ error: 'Failed to initiate Google Calendar connection' });
    }
  }
});
