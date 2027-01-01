import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { LONG, STAYS, anyRecord, day, id, listOf, optional, recordOf, text, yesNo } from '../../../lib/api/accepts.js';
import { NotFoundError } from '../../../lib/errors/index.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import {
  readEventLinks,
  verifyEventLinks,
  withoutHiddenLinks,
  readInstructorId,
  verifyInstructor,
  readGroupIds,
  verifyGroups,
  groupMembersToAddWhere,
} from '../../../lib/calendar/eventLinks';
import { readChangedTimes } from '../../../lib/calendar/eventTimes.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersOfGroups, takeOffWithoutGroup } from '../../../lib/projects/projectMembers';

// Each screen sends something else: the window its form, a card its new times, the calendars the whole session as it
// was read. So what isn't sent stays, and what isn't kept here is left out, not refused. A session saved long ago
// comes back as it is: any year, and kinds of event or time zones that no window offers now.
const CHANGES = {
  title: optional(text('The title'), { empty: STAYS }),
  description: optional(text('The description', { max: LONG })),
  eventType: optional(text('The kind of event')),
  start: optional(day('The start', { anyYear: true }), { empty: STAYS }),
  end: optional(day('The end', { anyYear: true }), { empty: STAYS }),
  allDay: optional(yesNo('"All day"'), { empty: STAYS }),
  color: optional(text('The colour')),
  textColor: optional(text('The colour of the text')),
  backgroundColor: optional(text('The colour behind it')),
  borderColor: optional(text('The colour of the border')),
  editable: optional(yesNo('"Can be changed"')),
  eventStatus: optional(text('The status')),
  timezone: optional(text('The time zone')),
  deliveryMode: optional(text('In person or remote')),
  meetingLink: optional(text('The link to the meeting')),
  location: optional(text('The place'), { empty: '' }),
  extendedProps: optional(anyRecord('What is kept with the event'), { empty: STAYS }),
  courseId: optional(id('The course\'s number')),
  supportActivityId: optional(id('The support activity\'s number')),
  roomId: optional(id('The room\'s number')),
  // Sent without one: the session has no instructor any more
  instructor: optional(recordOf('The instructor', { id: optional(id('The instructor\'s number')) })),
  selectedGroups: optional(listOf('The list of groups', id('a group\'s number')), { empty: STAYS }),
};

export default createHandler({
  accepts: { POST: { body: { eventId: id('The event\'s number'), event: recordOf('The event', CHANGES) } } },
  POST: async (req, res) => {
    const { event, eventId } = req.body;

    // Verify the event belongs to a project in the user's org
    const existingEvent = await prisma.events.findUnique({
      where: { id: eventId },
      include: { project: { select: { sub_organizationId: true } } }
    });

    if (!existingEvent || !req.orgContext.subOrganizationIds.includes(existingEvent.project.sub_organizationId)) {
      throw new NotFoundError('Event not found');
    }

    // The course, support activity and room must be the organisation's own
    const links = await withoutHiddenLinks(prisma, req.orgContext.subOrganizationIds, readEventLinks(event), existingEvent, event);
    await verifyEventLinks(prisma, req.orgContext.subOrganizationIds, links);

    // The instructor must be the organisation's own; groups must be this event's project's
    const instructorId = readInstructorId(event);
    await verifyInstructor(prisma, req.orgContext.subOrganizationIds, instructorId);
    const newGroupIds = readGroupIds(event.selectedGroups);
    await verifyGroups(prisma, existingEvent.projectId, newGroupIds);

    const times = readChangedTimes(event, existingEvent);

    // The place of a session is kept together with its notes and with what an import noted. The window of a session
    // sends the place alone: the others stay then.
    const sentProps = Object.keys(event.extendedProps ?? {}).length > 0 ? event.extendedProps : undefined;
    const changesProps = sentProps !== undefined || event.location !== undefined || event.deliveryMode === 'remote';
    const extendedProps = {
      ...(sentProps ?? existingEvent.extendedProps),
      ...(event.location !== undefined && { location: event.location })
    };

    // A remote session has no place
    if (event.deliveryMode === 'remote') {
      delete extendedProps.location;
    }

    // Only the fields of the database
    const updateData = {
      title: event.title,
      description: event.description,
      eventType: event.eventType,
      ...times,
      allDay: event.allDay,
      color: event.color,
      textColor: event.textColor,
      backgroundColor: event.backgroundColor,
      borderColor: event.borderColor,
      editable: event.editable,
      eventStatus: event.eventStatus,
      extendedProps: changesProps ? extendedProps : undefined,
      timezone: event.timezone,
      deliveryMode: event.deliveryMode,
      meetingLink: event.meetingLink,
      ...('courseId' in links && { courseId: links.courseId }),
      ...('supportActivityId' in links && { supportActivityId: links.supportActivityId }),
      ...('roomId' in links && { roomId: links.roomId })
    };

    // Remove undefined values
    Object.keys(updateData).forEach(key => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    // Use transaction to update both event and groups
    const result = await prisma.$transaction(async (tx) => {
      const updatedEvent = await tx.events.update({
        where: { id: eventId },
        data: updateData,
      });

      // Handle instructor assignment if instructor is provided
      if (instructorId !== undefined) {

        await tx.event_instructors.deleteMany({
          where: { eventId }
        });

        if (instructorId) {
          await tx.event_instructors.create({
            data: {
              eventId,
              instructorId: instructorId,
              role: 'lead'
            }
          });
        }
      }

      // Handle group assignments if selectedGroups is provided
      if (newGroupIds !== undefined) {
        const currentGroupAssignments = await tx.event_groups.findMany({
          where: { eventsId: eventId },
          select: { groupId: true }
        });

        const currentGroupIds = currentGroupAssignments.map(eg => eg.groupId);

        const groupsToRemove = currentGroupIds.filter(currentId => !newGroupIds.includes(currentId));
        const groupsToAdd = newGroupIds.filter(newId => !currentGroupIds.includes(newId));

        // Update group assignments
        await tx.event_groups.deleteMany({
          where: { eventsId: eventId }
        });

        if (newGroupIds.length > 0) {
          const groupAssignments = newGroupIds.map(groupId => ({
            eventsId: eventId,
            groupId: groupId
          }));

          await tx.event_groups.createMany({
            data: groupAssignments
          });

          // Add attendees from newly assigned groups
          for (const groupId of groupsToAdd) {
            const groupParticipants = await tx.group_participants.findMany({
              // Only enrolments in this event's own project
              where: groupMembersToAddWhere(groupId, existingEvent.projectId),
              select: { participantId: true }
            });

            // Somebody who is already on the event keeps the attendance recorded for them
            if (groupParticipants.length > 0) {
              await tx.event_attendees.createMany({
                data: groupParticipants.map(gp => ({
                  eventsId: eventId,
                  enrolleeId: gp.participantId,
                  attendance_status: 'scheduled',
                  attendanceType: 'group',
                  createdBy: req.orgContext.userId
                })),
                skipDuplicates: true
              });
            }
          }
        }

        // Who came with a group that left goes too, where nothing is recorded of them yet
        if (groupsToRemove.length > 0) {
          await takeOffWithoutGroup(tx, { eventIds: [eventId], enrolleeIds: await membersOfGroups(tx, groupsToRemove) });
        }
      }

      return updatedEvent;
    });

    // Only trigger calendar sync when calendar-relevant fields changed
    const calendarRelevantFields = ['title', 'description', 'start', 'end', 'allDay', 'timezone', 'deliveryMode', 'meetingLink'];
    const hasCalendarRelevantChanges = calendarRelevantFields.some(field => updateData[field] !== undefined)
      || (updateData.extendedProps && 'location' in updateData.extendedProps);

    // Single query: resolve user and check for active calendar integrations
    const dbUser = hasCalendarRelevantChanges
      ? await prisma.user.findUnique({
          where: { workos_user_id: req.orgContext.userId },
          select: { id: true, calendar_integrations: { where: { isActive: true, OR: [{ lastSyncError: null }, { lastSyncError: { not: { contains: 'invalid_grant' } } }] }, select: { id: true }, take: 1 } },
        })
      : null;
    const calendarSyncTriggered = hasCalendarRelevantChanges && dbUser?.calendar_integrations?.length > 0;

    res.status(200).json({
      success: true,
      message: 'Event and group assignments updated successfully',
      updatedEvent: result,
      calendarSyncTriggered
    });

    // Calendar sync (non-blocking, fire-and-forget)
    if (calendarSyncTriggered) {
      syncEventToCalendars(eventId, 'update', dbUser.id, { subOrganizationIds: req.orgContext.subOrganizationIds }).catch(err =>
        logFailure('[CALENDAR_SYNC] Update sync failed:', err, req)
      );
    }
  }
});
