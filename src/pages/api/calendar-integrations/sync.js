/**
 * POST /api/calendar-integrations/sync
 *
 * Triggers a full sync of the current organisation's events to the user's
 * connected calendars. Optionally limited to one project of that organisation.
 */

import { id, oneOf, optional } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { syncAllProjectEvents } from '../../../lib/calendar/calendarSyncService';
import { canViewAll } from '../../../lib/auth/permissionService.js';
import prisma from '../../../lib/prisma';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'auth',
  accepts: {
    POST: {
      body: {
        projectId: optional(id('The project\'s number')),
        syncScope: optional(oneOf('What to sync', ['future', 'all'])),
      },
    },
  },
  POST: async (req, res) => {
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

      // A sync only takes events of the caller's current organisation
      const subOrganizationIds = req.orgContext?.subOrganizationIds;
      if (!Array.isArray(subOrganizationIds) || subOrganizationIds.length === 0) {
        return res.status(403).json({ error: 'Select an organization before syncing' });
      }

      const { projectId, syncScope } = req.body;
      const futureOnly = syncScope !== 'all';

      // Same rule as the project list: without it, only the caller's own projects
      const permissions = Array.isArray(req.orgContext.permissions) ? req.orgContext.permissions : [];
      const viewAllProjects = req.orgContext.isAdmin === true || canViewAll(permissions, 'projects');

      const result = await syncAllProjectEvents(user.id, projectId, { futureOnly, subOrganizationIds, viewAllProjects });

      // If all integrations were skipped due to auth errors, return early with their message
      if (result.message) {
        return res.status(200).json({ success: false, ...result });
      }

      const sessions = futureOnly ? 'upcoming sessions' : 'sessions';
      const message = result.total === 0
        ? `Nothing was sent: ${result.inClosedProjects ? `the ${sessions} are in projects that are on hold, completed, cancelled or archived` : `there are no ${sessions}`}`
        : `Synced ${result.synced} ${futureOnly ? 'upcoming ' : ''}events${result.errors > 0 ? ` with ${result.errors} errors` : ''}`;
      res.status(200).json({
        success: true,
        message,
        ...result,
      });
    } catch (error) {
      logFailure('[CALENDAR_INTEGRATIONS] Sync error:', error, req);
      res.status(500).json({ error: 'Failed to sync calendar events' });
    }
  }
});
