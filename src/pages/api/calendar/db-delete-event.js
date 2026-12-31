import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  POST: async (req, res) => {
    const { eventId } = req.body;

    if (!eventId) {
      throw new ValidationError('Event ID is required');
    }

    const id = parseInt(eventId);
    if (isNaN(id)) {
      throw new ValidationError('Invalid event ID');
    }

    // Verify the event belongs to a project in the user's org
    const event = await prisma.events.findUnique({
      where: { id },
      include: { project: { select: { sub_organizationId: true } } }
    });

    if (!event || !req.orgContext.subOrganizationIds.includes(event.project.sub_organizationId)) {
      throw new NotFoundError('Event not found');
    }

    // Pre-capture calendar event mappings before deletion (cascade will remove them)
    const mappings = await prisma.calendar_event_mappings.findMany({
      where: { eventId: id },
    });

    await prisma.events.delete({
      where: { id }
    });

    // Only check for calendar sync if there are mappings to clean up
    let calendarSyncTriggered = false;
    let dbUser = null;
    if (mappings.length > 0) {
      dbUser = await prisma.user.findUnique({
        where: { workos_user_id: req.orgContext.userId },
        select: { id: true, calendar_integrations: { where: { isActive: true, OR: [{ lastSyncError: null }, { lastSyncError: { not: { contains: 'invalid_grant' } } }] }, select: { id: true }, take: 1 } },
      });
      calendarSyncTriggered = dbUser?.calendar_integrations?.length > 0;
    }

    res.status(200).json({ message: 'Event deleted and removed from database', success: true, calendarSyncTriggered });

    // Calendar sync — delete from external calendars (non-blocking, fire-and-forget)
    if (calendarSyncTriggered) {
      syncEventToCalendars(id, 'delete', dbUser.id, { preDeleteMappings: mappings }).catch(err =>
        logFailure('[CALENDAR_SYNC] Delete sync failed:', err, req)
      );
    }
  }
});
