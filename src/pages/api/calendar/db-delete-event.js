import { createHandler } from '../../../lib/api/createHandler';
import { id as idOfKind } from '../../../lib/api/accepts.js';
import { requireEvent } from '../../../lib/api/orgGuards.js';
import { whoHasCalendar } from '../../../lib/api/signedInPerson.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  accepts: { POST: { body: { eventId: idOfKind('The event\'s number') } } },
  POST: async (req, res) => {
    const { eventId: id } = req.body;

    await requireEvent(req, id, { select: { id: true } });

    // Pre-capture calendar event mappings before deletion (cascade will remove them)
    const mappings = await req.db.calendar_event_mappings.findMany({
      where: { eventId: id },
    });

    await req.db.events.delete({
      where: { id }
    });

    // Only check for calendar sync if there are mappings to clean up
    const dbUser = mappings.length > 0 ? await whoHasCalendar(req) : null;
    const calendarSyncTriggered = dbUser !== null;

    res.status(200).json({ message: 'Event deleted and removed from database', success: true, calendarSyncTriggered });

    // Calendar sync — delete from external calendars (non-blocking, fire-and-forget)
    if (calendarSyncTriggered) {
      syncEventToCalendars(id, 'delete', dbUser.id, { preDeleteMappings: mappings }).catch(err =>
        logFailure('[CALENDAR_SYNC] Delete sync failed:', err, req)
      );
    }
  }
});
