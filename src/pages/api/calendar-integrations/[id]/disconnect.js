/**
 * POST /api/calendar-integrations/[id]/disconnect
 *
 * Disconnects a calendar integration, deactivates it, and cleans up event mappings.
 */

import { createHandler } from '../../../../lib/api/createHandler';
import { id as idOfKind } from '../../../../lib/api/accepts.js';
import { disconnectIntegration } from '../../../../lib/calendar/calendarSyncService';
import { NotFoundError } from '../../../../lib/errors/index.js';
import prisma from '../../../../lib/prisma';

export default createHandler({
  scope: 'auth',
  accepts: { POST: { query: { id: idOfKind('The number of the calendar connection') } } },
  POST: async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { workos_user_id: req.orgContext.userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundError('User not found');

    try {
      await disconnectIntegration(user.id, req.query.id);
    } catch (error) {
      if (error.message === 'Integration not found') throw new NotFoundError('Integration not found');
      throw error;
    }
    res.status(200).json({ success: true, message: 'Calendar integration disconnected' });
  }
});
