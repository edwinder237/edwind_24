/**
 * POST /api/events/duplicate
 *
 * Makes a copy of a session at another time (see lib/projects/copyEvent.js). The request only names the
 * session and the new time; everything else is read from the session itself.
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError, ValidationError, ForbiddenError } from '../../../lib/errors/index.js';
import { copyEvent } from '../../../lib/projects/copyEvent.js';
import { requireOrder } from '../../../lib/calendar/eventTimes.js';
import { getOrgSubscription } from '../../../lib/features/subscriptionService';
import { canAccessFeature } from '../../../lib/features/featureAccess';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName } from '../../../lib/api/signedInPerson.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import { logFailure } from '../../../lib/errors/errorLog.js';

/** A time from a request, or null when it is not one */
const readTime = value => {
  const time = typeof value === 'string' ? new Date(value) : null;
  return time && !Number.isNaN(time.getTime()) ? time : null;
};

export default createHandler({
  POST: async (req, res) => {
    const { orgContext } = req;
    const { eventId } = req.body;
    const start = readTime(req.body.start);
    const end = readTime(req.body.end);

    if (!eventId || !start || !end) {
      throw new ValidationError('Event ID, start and end are required');
    }
    requireOrder(start, end);

    // The same plan rule as for a new session
    const subscription = await getOrgSubscription(orgContext.organizationId);
    if (subscription && !canAccessFeature({ subscription, featureKey: 'event_management' }).canAccess) {
      throw new ForbiddenError('Event management is not available on your current plan');
    }

    const copy = await copyEvent({ db: prisma, orgContext, eventId, start, end });
    if (!copy) {
      throw new NotFoundError('Event not found');
    }

    // The course's history gets the same line as for a new session
    if (copy.courseId) {
      const project = await prisma.projects.findUnique({ where: { id: copy.projectId }, select: { title: true } });
      await createAuditLog(prisma, {
        courseId: copy.courseId,
        entityType: 'event',
        entityId: copy.id,
        actionType: 'create',
        metadata: {
          title: copy.title,
          eventType: copy.eventType || 'other',
          start: copy.start,
          end: copy.end,
          projectId: copy.projectId,
          projectTitle: project?.title || 'Unknown Project',
          deliveryMode: copy.deliveryMode || 'in_person'
        },
        changedBy: orgContext.userId,
        changedByName: await signedInName(req)
      });
    }

    const dbUser = await prisma.user.findUnique({
      where: { workos_user_id: orgContext.userId },
      select: { id: true, calendar_integrations: { where: { isActive: true, OR: [{ lastSyncError: null }, { lastSyncError: { not: { contains: 'invalid_grant' } } }] }, select: { id: true }, take: 1 } }
    });
    const calendarSyncTriggered = dbUser?.calendar_integrations?.length > 0;

    res.status(200).json({ success: true, eventId: copy.id, calendarSyncTriggered });

    // Only into the calendar of the person who made the copy, as for a new session. Nobody is invited.
    if (calendarSyncTriggered) {
      syncEventToCalendars(copy.id, 'create', dbUser.id, { subOrganizationIds: orgContext.subOrganizationIds }).catch(err =>
        logFailure('[CALENDAR_SYNC] Create sync failed:', err, req)
      );
    }
  }
});
