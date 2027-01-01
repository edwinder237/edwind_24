import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { NotFoundError, ValidationError } from '../../../lib/errors/index.js';
import { syncEventToCalendars } from '../../../lib/calendar/calendarSyncService';
import {
  readEventLinks,
  verifyEventLinks,
  withoutHiddenLinks,
  readInstructorId,
  verifyInstructor,
  readGroupIds,
  verifyGroups,
  toId,
  groupMembersToAddWhere,
} from '../../../lib/calendar/eventLinks';
import { readChangedTimes } from '../../../lib/calendar/eventTimes.js';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { membersOfGroups, takeOffWithoutGroup } from '../../../lib/projects/projectMembers';

export default createHandler({
  POST: async (req, res) => {
    const { event, eventId } = req.body;

    if (!eventId) {
      throw new ValidationError('Event ID is required');
    }

    const parsedEventId = toId(eventId);
    if (parsedEventId === null) {
      throw new ValidationError('Invalid event ID');
    }

    // Verify the event belongs to a project in the user's org
    const existingEvent = await prisma.events.findUnique({
      where: { id: parsedEventId },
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
    const newGroupIds = readGroupIds(event?.selectedGroups);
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
        where: { id: parsedEventId },
        data: updateData,
      });

      // Handle instructor assignment if instructor is provided
      if (instructorId !== undefined) {

        await tx.event_instructors.deleteMany({
          where: { eventId: parsedEventId }
        });

        if (instructorId) {
          await tx.event_instructors.create({
            data: {
              eventId: parsedEventId,
              instructorId: instructorId,
              role: 'lead'
            }
          });
        }
      }

      // Handle group assignments if selectedGroups is provided
      if (newGroupIds !== undefined) {
        const currentGroupAssignments = await tx.event_groups.findMany({
          where: { eventsId: parsedEventId },
          select: { groupId: true }
        });

        const currentGroupIds = currentGroupAssignments.map(eg => eg.groupId);

        const groupsToRemove = currentGroupIds.filter(currentId => !newGroupIds.includes(currentId));
        const groupsToAdd = newGroupIds.filter(newId => !currentGroupIds.includes(newId));

        // Update group assignments
        await tx.event_groups.deleteMany({
          where: { eventsId: parsedEventId }
        });

        if (newGroupIds.length > 0) {
          const groupAssignments = newGroupIds.map(groupId => ({
            eventsId: parsedEventId,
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
                  eventsId: parsedEventId,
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
          await takeOffWithoutGroup(tx, { eventIds: [parsedEventId], enrolleeIds: await membersOfGroups(tx, groupsToRemove) });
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
      syncEventToCalendars(parsedEventId, 'update', dbUser.id, { subOrganizationIds: req.orgContext.subOrganizationIds }).catch(err =>
        logFailure('[CALENDAR_SYNC] Update sync failed:', err, req)
      );
    }
  }
});
