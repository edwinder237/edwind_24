import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { ownContent, ownsRecord, readSubOrganizationIds, toRecordId } from '../../../lib/prisma/tenancy.js';
import { attendeesStillIn } from '../../../lib/projects/projectMembers.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { sub_organizationId } = req.query;

    if (!sub_organizationId) {
      return res.status(400).json({ error: 'sub_organizationId is required' });
    }
    // The sub-organization must be one of the caller's own
    const subOrganizationIds = readSubOrganizationIds(req.orgContext) || [];
    const subOrganizationId = toRecordId(sub_organizationId);
    if (subOrganizationId === null || !subOrganizationIds.includes(subOrganizationId)) {
      return res.status(404).json({ error: 'Sub-organization not found' });
    }

    // Fetch all events for projects belonging to the sub-organization
    const events = await prisma.events.findMany({
      where: {
        project: {
          sub_organizationId: { in: subOrganizationIds },
          training_recipient: {
            sub_organizationId: subOrganizationId
          }
        }
      },
      include: {
        project: {
          select: {
            id: true,
            title: true,
            training_recipient: {
              select: {
                id: true,
                name: true
              }
            }
          }
        },
        course: {
          select: {
            id: true,
            title: true,
            summary: true,
            sub_organizationId: true
          }
        },
        event_attendees: {
          include: {
            enrollee: {
              select: {
                id: true,
                status: true,
                participant: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true
                  }
                }
              }
            }
          }
        },
        event_groups: {
          where: { groups: { project: ownContent(subOrganizationIds) } },
          include: {
            groups: {
              select: {
                id: true,
                groupName: true,
                chipColor: true
              }
            }
          }
        }
      },
      orderBy: {
        start: 'asc'
      }
    });

    // A course of another organization, named by an older event, is not shown
    const courseOf = ({ course }) => {
      if (!course || !ownsRecord(course.sub_organizationId, subOrganizationIds)) return null;
      return { id: course.id, title: course.title, summary: course.summary };
    };

    // Transform events to FullCalendar format
    const transformedEvents = events.map(event => ({
      id: event.id,
      title: event.title,
      description: event.description,
      start: event.start,
      end: event.end,
      allDay: event.allDay,
      backgroundColor: event.backgroundColor || '#4287f5',
      borderColor: event.borderColor || event.backgroundColor || '#4287f5',
      textColor: event.textColor || '#ffffff',
      editable: event.editable !== false, // Default to true if not specified
      eventType: event.eventType,
      eventStatus: event.eventStatus,
      extendedProps: {
        ...event.extendedProps,
        project: event.project,
        course: courseOf(event),
        attendeeCount: attendeesStillIn(event.event_attendees).length,
        groupCount: event.event_groups?.length || 0,
        groups: event.event_groups?.map(eg => eg.groups) || []
      }
    }));

    res.status(200).json({
      success: true,
      events: transformedEvents,
      count: transformedEvents.length
    });
  }
});