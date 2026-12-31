/**
 * GET /api/calendar-integrations/microsoft/connect
 *
 * Initiates Microsoft Calendar OAuth flow.
 * Redirects the browser to Microsoft's consent screen.
 */

import { createHandler } from '../../../../lib/api/createHandler';
import { getAuthUrl } from '../../../../lib/calendar/microsoftCalendarService';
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
      const user = await prisma.user.findUnique({
        where: { workos_user_id: workosUserId },
        select: { id: true },
      });
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      // Encrypted state for the provider, plus a cookie that ties the return to this browser
      const { state, cookie } = startConnect({ provider: 'microsoft', userId: user.id, returnUrl: req.query.returnUrl, encrypt });

      const authUrl = await getAuthUrl(state);
      appendCookie(res, cookie);
      res.redirect(authUrl);
    } catch (error) {
      logFailure('[MICROSOFT_CALENDAR] Connect error:', error, req);
      res.status(500).json({ error: 'Failed to initiate Microsoft Calendar connection' });
    }
  }
});
