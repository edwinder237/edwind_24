import { createHandler } from '../../../lib/api/createHandler';
import { LONG, day, id, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { ValidationError, ForbiddenError } from '../../../lib/errors/index.js';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { getOrgSubscription } from '../../../lib/features/subscriptionService';
import { canAccessFeature } from '../../../lib/features/featureAccess';
import { createAuditLog } from '../../../lib/utils/auditLog';
import { signedInName, whoHasCalendar } from '../../../lib/api/signedInPerson.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import { readEventLinks, verifyEventLinks } from '../../../lib/calendar/eventLinks';
import { requireOrder } from '../../../lib/calendar/eventTimes.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

// The window also sends the place, who teaches it and what it knows of the course: none of these is kept here
const NEW_EVENT = {
  title: optional(text('The title'), { empty: '' }),
  description: optional(text('The description', { max: LONG })),
  eventType: optional(text('The kind of event')),
  start: day('The start'),
  end: day('The end'),
  allDay: optional(yesNo('"All day"')),
  color: optional(text('The colour')),
  textColor: optional(text('The colour of the text')),
  timezone: optional(text('The time zone')),
  deliveryMode: optional(text('In person or remote')),
  meetingLink: optional(text('The link to the meeting')),
  courseId: optional(id('The course\'s number')),
  supportActivityId: optional(id('The support activity\'s number')),
  roomId: optional(id('The room\'s number')),
};

export default createHandler({
  accepts: { POST: { body: { projectId: id('The project\'s number'), newEvent: recordOf('The event', NEW_EVENT) } } },
  POST: async (req, res) => {
    const { newEvent, projectId } = req.body;
    if (newEvent.title === undefined) throw new ValidationError('The title is missing');
    const { start, end } = newEvent;
    requireOrder(start, end);

    const project = await requireProject(req, projectId, { select: { title: true } });

    // The course, support activity and room must be the organisation's own
    const links = readEventLinks(newEvent);
    await verifyEventLinks(req.db, links);

    // Check event_management feature access
    const subscription = await getOrgSubscription(req.orgContext.organizationId);
    if (subscription) {
      const featureCheck = canAccessFeature({
        subscription,
        featureKey: 'event_management'
      });
      if (!featureCheck.canAccess) {
        throw new ForbiddenError('Event management is not available on your current plan');
      }
    }

    const event = {
      title: newEvent.title,
      description: newEvent.description,
      eventType: newEvent.eventType || 'other',
      start,
      end,
      allDay: newEvent.allDay ?? false,
      color: newEvent.color,
      textColor: newEvent.textColor,
      backgroundColor: '#4285F4',
      borderColor: '#000000',
      editable: true,
      eventStatus: 'Active',
      timezone: newEvent.timezone || null,
      deliveryMode: newEvent.deliveryMode || 'in_person',
      meetingLink: newEvent.meetingLink || null,
      extendedProps: {},
      projectId,
      ...links
    };

    const createdEvent = await req.db.events.create({
      data: event,
    });

    // Log audit entry if event is linked to a course
    if (links.courseId) {
      await createAuditLog(req.db, {
        courseId: links.courseId,
        entityType: 'event',
        entityId: createdEvent.id,
        actionType: 'create',
        metadata: {
          title: newEvent.title,
          eventType: newEvent.eventType || 'other',
          start: start.toISOString(),
          end: end.toISOString(),
          projectId,
          projectTitle: project.title || 'Unknown Project',
          deliveryMode: newEvent.deliveryMode || 'in_person',
        },
        changedBy: req.orgContext.userId,
        changedByName: await signedInName(req),
      });
    }

    const dbUser = await whoHasCalendar(req);
    const calendarSyncTriggered = dbUser !== null;

    res.status(200).json({
      message: `${newEvent.title} Event created and saved to database`,
      calendarSyncTriggered
    });

    // Calendar sync (non-blocking, fire-and-forget)
    if (calendarSyncTriggered) {
      syncEventToCalendars(createdEvent.id, 'create', dbUser.id, { subOrganizationIds: req.orgContext.subOrganizationIds }).catch(err =>
        logFailure('[CALENDAR_SYNC] Create sync failed:', err, req)
      );
    }
  }
});
