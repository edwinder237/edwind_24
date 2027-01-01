import { id } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

/*
 * The agenda's fields: only what its screens read, from the query cache, the agenda store and the
 * events and groups stores (issue #230). The owner fields (sub_organization,
 * sub_organizationId, a support activity's curriculum, a room's training recipient) are read by
 * projectAnswer to hide another organization's records, which then takes them out of the answer.
 */

/** A person as the project's own list shows them: the pickers search by email and show tags. */
const PERSON_LISTED = Object.freeze({
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  participantStatus: true,
  tag: true,
  sub_organization: true,
  role: { select: { id: true, title: true, sub_organizationId: true } }
});

/** An instructor: the name, and the email the invitations and schedule emails go to. */
const INSTRUCTOR_SHOWN = Object.freeze({ id: true, firstName: true, lastName: true, email: true, sub_organizationId: true });

/** A group as the sessions show it */
const GROUP_SHOWN = Object.freeze({ id: true, groupName: true, chipColor: true });

/** An enrolment with its person. The status stays on the server */
const ENROLMENT = Object.freeze({ id: true, status: true, participant: { select: PERSON_LISTED } });

/*
 * The people of a session or a group, and the groups of a session, are read by number only: the project's own people and
 * groups are in the same answer, and are put in here in code (withPeopleAndGroups). A filter on the joined enrolment,
 * on its status or on whose it is, lets PostgreSQL choose, once a statement has run a few times on a connection, a plan
 * that walks every enrolment of the organization.
 */
export const AGENDA_FIELDS = {
  id: true,
  title: true,
  projectStatus: true,
  startDate: true,
  endDate: true,
  trainingRecipientId: true,
  events: {
    where: { deletedAt: null },
    orderBy: { start: 'asc' },
    select: {
      id: true,
      title: true,
      description: true,
      eventType: true,
      projectId: true,
      courseId: true,
      supportActivityId: true,
      start: true,
      end: true,
      allDay: true,
      color: true,
      backgroundColor: true,
      borderColor: true,
      extendedProps: true,
      timezone: true,
      deliveryMode: true,
      meetingLink: true,
      roomId: true,
      course: {
        select: {
          id: true,
          title: true,
          courseCategory: true,
          code: true,
          version: true,
          sub_organizationId: true,
          // The order is kept without sending moduleOrder and ActivityOrder
          modules: {
            orderBy: { moduleOrder: 'asc' },
            select: {
              id: true,
              title: true,
              activities: {
                orderBy: { ActivityOrder: 'asc' },
                select: { id: true, title: true, summary: true, duration: true, activityType: true, contentUrl: true }
              }
            }
          },
          course_participant_roles: {
            select: { isRequired: true, role: { select: { id: true, sub_organizationId: true } } }
          }
        }
      },
      // Owner only: a support activity of another organization hides its id
      supportActivity: { select: { curriculum: { select: { sub_organizationId: true } } } },
      event_attendees: { orderBy: { id: 'asc' }, select: { id: true, enrolleeId: true, attendance_status: true } },
      event_groups: { select: { groupId: true } },
      event_instructors: { select: { instructor: { select: INSTRUCTOR_SHOWN } } },
      room: { select: { name: true, location: true, training_recipient: { select: { sub_organizationId: true } } } }
    }
  },
  groups: {
    select: {
      ...GROUP_SHOWN,
      projectId: true,
      participants: { orderBy: { id: 'asc' }, select: { id: true, participantId: true } },
      group_curriculums: {
        select: {
          isActive: true,
          curriculum: {
            select: {
              id: true,
              title: true,
              description: true,
              sub_organizationId: true,
              curriculum_courses: {
                select: { courseId: true, course: { select: { id: true, title: true, sub_organizationId: true } } }
              }
            }
          }
        }
      }
    }
  },
  participants: { select: ENROLMENT },
  project_curriculums: {
    select: {
      curriculum: {
        select: {
          id: true,
          title: true,
          sub_organizationId: true,
          curriculum_courses: {
            select: {
              course: {
                select: {
                  id: true,
                  title: true,
                  version: true,
                  sub_organizationId: true,
                  course_participant_roles: {
                    select: { isRequired: true, role: { select: { id: true, sub_organizationId: true } } }
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  project_instructors: {
    select: { instructorType: true, instructor: { select: INSTRUCTOR_SHOWN } }
  }
};

/**
 * Records by their number: those that are read already, and the few that an older link leads to in another project.
 *
 * @param {Object[]} read
 * @param {number[]} named
 * @param {(numbers: number[]) => Promise<Object[]>} readMore
 */
async function byNumber(read, named, readMore) {
  const known = new Map(read.map((record) => [record.id, record]));
  const others = [...new Set(named.filter((id) => !known.has(id)))];
  if (others.length > 0) for (const record of await readMore(others)) known.set(record.id, record);
  return known;
}

/** The person as sessions and groups show them: no address, and the role by its name */
function personShown({ id, firstName, lastName, sub_organization, role }) {
  return { id, firstName, lastName, sub_organization, role: role && { title: role.title, sub_organizationId: role.sub_organizationId } };
}

/** The agenda with its people and groups where they belong. Who was taken out of the project is in none of them. */
async function withPeopleAndGroups(db, { events, groups, participants, ...agenda }) {
  const attendees = events.flatMap((event) => event.event_attendees);
  const enrolments = await byNumber(
    participants,
    [...attendees.map(({ enrolleeId }) => enrolleeId), ...groups.flatMap((group) => group.participants.map(({ participantId }) => participantId))],
    (ids) => db.project_participants.findMany({ where: { id: { in: ids } }, select: ENROLMENT })
  );
  const groupsShown = await byNumber(
    groups,
    events.flatMap((event) => event.event_groups.map(({ groupId }) => groupId)),
    (ids) => db.groups.findMany({ where: { id: { in: ids } }, select: GROUP_SHOWN })
  );
  const stillEnrolled = (id) => (enrolments.get(id)?.status ?? 'removed') !== 'removed';
  const enrolmentShown = (id) => ({ id, participant: personShown(enrolments.get(id).participant) });
  const groupShown = ({ id, groupName, chipColor }) => ({ id, groupName, chipColor });

  return {
    ...agenda,
    events: events.map((event) => ({
      ...event,
      event_attendees: event.event_attendees.filter(({ enrolleeId }) => stillEnrolled(enrolleeId)).map((row) => ({ ...row, enrollee: enrolmentShown(row.enrolleeId) })),
      event_groups: event.event_groups.filter(({ groupId }) => groupsShown.has(groupId)).map(({ groupId }) => ({ groupId, groups: groupShown(groupsShown.get(groupId)) }))
    })),
    groups: groups.map((group) => ({
      ...group,
      participants: group.participants.filter(({ participantId }) => stillEnrolled(participantId)).map(({ id, participantId }) => ({ id, participant: enrolmentShown(participantId) }))
    })),
    participants: participants.filter(({ id }) => stillEnrolled(id)).map(({ status, ...enrolment }) => enrolment)
  };
}

/** After projectAnswer, the owner-only links are empty: they leave the answer. */
function withoutOwnerLinks(event) {
  const { supportActivity, ...shown } = event;
  if (shown.room) {
    const { training_recipient, ...room } = shown.room;
    shown.room = room;
  }
  return shown;
}

export default createHandler({
  scope: 'org',
  accepts: { POST: { body: { projectId: id('The project\'s number') } } },
  POST: async (req, res) => {
    // The project must be the caller's organization's
    const { id: projectId } = await requireProject(req, req.body.projectId, { select: { id: true } });

    try {
    // The whole agenda at once, with only the fields its screens read (see AGENDA_FIELDS)
    const agenda = await req.db.projects.findUnique({
      where: { id: projectId },
      select: AGENDA_FIELDS
    });

    if (!agenda) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const agendaData = projectAnswer(await withPeopleAndGroups(req.db, agenda), readSubOrganizationIds(req.orgContext));

    // Fetch available rooms based on project's training recipient
    let availableRooms = [];
    if (agendaData.trainingRecipientId) {
      availableRooms = await req.db.rooms.findMany({
        where: {
          trainingRecipientId: agendaData.trainingRecipientId,
          isActive: true
        },
        select: { id: true, name: true, location: true, capacity: true },
        orderBy: {
          name: 'asc'
        }
      });
    }

    // Calculate additional metrics that might be useful for agenda
    const metrics = {
      totalEvents: agendaData.events.length,
      totalParticipants: agendaData.participants.length,
      totalGroups: agendaData.groups.length,
      totalInstructors: agendaData.project_instructors.length,
      eventsThisWeek: agendaData.events.filter(event => {
        const eventDate = new Date(event.start);
        const now = new Date();
        const weekStart = new Date(now.setDate(now.getDate() - now.getDay()));
        const weekEnd = new Date(now.setDate(now.getDate() - now.getDay() + 6));
        return eventDate >= weekStart && eventDate <= weekEnd;
      }).length,
      upcomingEvents: agendaData.events.filter(event => {
        const eventDate = new Date(event.start);
        const now = new Date();
        return eventDate > now;
      }).length,
      completedEvents: agendaData.events.filter(event => {
        const eventDate = new Date(event.end);
        const now = new Date();
        return eventDate < now;
      }).length
    };

    // Structure the response
    const response = {
      projectInfo: {
        id: agendaData.id,
        title: agendaData.title,
        projectStatus: agendaData.projectStatus,
        startDate: agendaData.startDate,
        endDate: agendaData.endDate,
        trainingRecipientId: agendaData.trainingRecipientId
      },
      events: agendaData.events.map(withoutOwnerLinks),
      groups: agendaData.groups,
      participants: agendaData.participants,
      curriculums: agendaData.project_curriculums,
      instructors: agendaData.project_instructors,
      rooms: availableRooms,
      metrics: metrics,
      timestamp: new Date().toISOString()
    };

    res.status(200).json({
      success: true,
      data: response
    });

    } catch (error) {
      logFailure('Error fetching project agenda:', error, req);
      res.status(500).json({
        error: 'Failed to fetch project agenda'
      });
    }
  }
});
