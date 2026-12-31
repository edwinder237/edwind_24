/**
 * A copy of a session, at another time.
 *
 * It carries what the session is (title, course, room, ...), its instructors, its groups and the people
 * who are on it now. It carries nothing that happened in it: everybody starts as "scheduled", and there
 * is no progress and there are no notes.
 *
 * What is linked to the session is not trusted because of that link: a course, support activity, room or
 * instructor of another organization, a group of another project, a person who was removed from the
 * project, and a deleted person or instructor stay behind.
 *
 * The database is passed in, so the unit tests run without one.
 */

import { ownEventLinks } from '../calendar/eventLinks.js';
import { findOwnEvent, ownSubOrganizationIds, projectLinks } from './ownProject.js';

/**
 * @param {Object} params
 * @param {Object} params.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} params.orgContext - Verified request context
 * @param {unknown} params.eventId - Event id from the request
 * @param {Date} params.start
 * @param {Date} params.end
 * @returns {Promise<Object|null>} The new event, or null when the session is not one of the signed-in organization
 */
export async function copyEvent({ db, orgContext, eventId, start, end }) {
  const event = await findOwnEvent({
    db,
    orgContext,
    eventId,
    include: projectId => {
      const { eventInstructors, eventGroups, eventAttendees } = projectLinks({ projectId, orgContext });
      return {
        courseVersion: { select: { courseId: true } },
        event_instructors: { where: { instructor: { ...eventInstructors.where.instructor, deletedAt: null } }, select: { instructorId: true, role: true } },
        event_groups: { where: eventGroups.where, select: { groupId: true } },
        event_attendees: { where: { enrollee: { ...eventAttendees.where.enrollee, participant: { deletedAt: null } } }, select: { enrolleeId: true, attendanceType: true } }
      };
    }
  });
  if (!event) return null;

  const links = await ownEventLinks(db, ownSubOrganizationIds(orgContext), event);
  const location = event.extendedProps?.location;

  // All of it, or none of it
  return db.$transaction(async tx => {
    const copy = await tx.events.create({
      data: {
        projectId: event.projectId,
        title: event.title,
        description: event.description,
        eventType: event.eventType,
        start,
        end,
        allDay: event.allDay,
        color: event.color,
        textColor: event.textColor,
        backgroundColor: event.backgroundColor,
        borderColor: event.borderColor,
        editable: true,
        eventStatus: 'Active',
        timezone: event.timezone,
        deliveryMode: event.deliveryMode,
        meetingLink: event.meetingLink,
        extendedProps: location ? { location } : {},
        ...links,
        ...(links.courseId && event.courseVersion?.courseId === links.courseId && { courseVersionId: event.courseVersionId })
      }
    });

    await tx.event_instructors.createMany({
      data: event.event_instructors.map(({ instructorId, role }) => ({ eventId: copy.id, instructorId, role }))
    });
    await tx.event_groups.createMany({
      data: event.event_groups.map(({ groupId }) => ({ eventsId: copy.id, groupId }))
    });
    await tx.event_attendees.createMany({
      data: event.event_attendees.map(({ enrolleeId, attendanceType }) => ({
        eventsId: copy.id,
        enrolleeId,
        attendanceType,
        attendance_status: 'scheduled',
        createdBy: orgContext.userId,
        updatedby: orgContext.userId
      }))
    });

    return copy;
  });
}
