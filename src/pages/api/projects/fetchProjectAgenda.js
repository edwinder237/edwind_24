import prisma from "../../../lib/prisma";
import { createHandler } from '../../../lib/api/createHandler';
import { requireProject } from '../../../lib/api/orgGuards.js';
import { readSubOrganizationIds } from '../../../lib/prisma/tenancy.js';
import { projectAnswer } from '../../../lib/projects/projectAnswer.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

/*
 * The agenda's fields: only what its screens read, from the query cache, the agenda store and the
 * events and groups stores (issue #230). The owner fields (sub_organization,
 * sub_organizationId, a support activity's curriculum, a room's training recipient) are read by
 * projectAnswer to hide another organization's records, which then takes them out of the answer.
 */

/** A person as the agenda's event and group lists show them. */
const PERSON_SHOWN = Object.freeze({
  id: true,
  firstName: true,
  lastName: true,
  sub_organization: true,
  role: { select: { title: true, sub_organizationId: true } }
});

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

const notRemoved = { status: { not: 'removed' } };

/*
 * People taken out of the project ("removed") are left out of events and groups in code, not in
 * the query: a filter on the joined enrolment's status lets PostgreSQL choose, once a statement has
 * run a few times on a connection, a plan that walks every enrolment of every organization.
 * The query reads by event and group only, with each enrolment's status, which leaves the answer.
 */
const ENROLMENT_STATUS = Object.freeze({ status: true });

/** A group's members, each with their enrolment (and its status) and the person. */
const groupMembers = (person) => ({
  orderBy: { id: 'asc' },
  select: { id: true, participant: { select: { id: true, ...ENROLMENT_STATUS, participant: { select: person } } } }
});

/** Only enrolments still in the project, without their status. */
function stillEnrolled(rows, enrolmentOf, withoutStatus) {
  return rows.filter((row) => {
    const enrolment = enrolmentOf(row);
    return enrolment && enrolment.status !== 'removed';
  }).map(withoutStatus);
}

const withoutEnrolmentStatus = (enrolment) => {
  const { status, ...shown } = enrolment;
  return shown;
};

/** An event's attendees and a group's members: only people still in the project. */
export function onlyEnrolled(answer) {
  return {
    ...answer,
    events: answer.events.map((event) => ({
      ...event,
      event_attendees: stillEnrolled(event.event_attendees, (row) => row.enrollee, (row) => ({ ...row, enrollee: withoutEnrolmentStatus(row.enrollee) }))
    })),
    groups: answer.groups.map((group) => ({
      ...group,
      participants: stillEnrolled(group.participants, (row) => row.participant, (row) => ({ ...row, participant: withoutEnrolmentStatus(row.participant) }))
    }))
  };
}

export function agendaFields(own) {
  return {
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
              where: { role: own },
              select: { isRequired: true, role: { select: { id: true, sub_organizationId: true } } }
            }
          }
        },
        // Owner only: a support activity of another organization hides its id
        supportActivity: { select: { curriculum: { select: { sub_organizationId: true } } } },
        event_attendees: {
          orderBy: { id: 'asc' },
          select: {
            id: true,
            enrolleeId: true,
            attendance_status: true,
            enrollee: { select: { id: true, ...ENROLMENT_STATUS, participant: { select: PERSON_SHOWN } } }
          }
        },
        event_groups: {
          where: { groups: { project: own } },
          select: { groupId: true, groups: { select: { id: true, groupName: true, chipColor: true } } }
        },
        event_instructors: { select: { instructor: { select: INSTRUCTOR_SHOWN } } },
        room: { select: { name: true, location: true, training_recipient: { select: { sub_organizationId: true } } } }
      }
    },
    groups: {
      select: {
        id: true,
        projectId: true,
        groupName: true,
        chipColor: true,
        participants: groupMembers(PERSON_SHOWN),
        group_curriculums: {
          where: { curriculum: own },
          select: {
            isActive: true,
            curriculum: {
              select: {
                id: true,
                title: true,
                description: true,
                sub_organizationId: true,
                curriculum_courses: {
                  where: { course: own },
                  select: { courseId: true, course: { select: { id: true, title: true, sub_organizationId: true } } }
                }
              }
            }
          }
        }
      }
    },
    participants: {
      where: notRemoved,
      select: { id: true, participant: { select: PERSON_LISTED } }
    },
    project_curriculums: {
      where: { curriculum: own },
      select: {
        curriculum: {
          select: {
            id: true,
            title: true,
            sub_organizationId: true,
            curriculum_courses: {
              where: { course: own },
              select: {
                course: {
                  select: {
                    id: true,
                    title: true,
                    version: true,
                    sub_organizationId: true,
                    course_participant_roles: {
                      where: { role: own },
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
  POST: async (req, res) => {
    const { projectId } = req.body;

    if (!projectId) {
      throw new ValidationError('Project ID is required');
    }

    // The project must be the caller's organization's
    const { id } = await requireProject(req, projectId, { select: { id: true } });
    const ids = readSubOrganizationIds(req.orgContext);
    const own = { sub_organizationId: { in: ids } };

    try {
    // One query for the whole agenda, with only the fields its screens read (see agendaFields)
    const agenda = await prisma.projects.findUnique({
      where: { id },
      select: agendaFields(own)
    });

    if (!agenda) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const agendaData = onlyEnrolled(projectAnswer(agenda, ids));

    // Fetch available rooms based on project's training recipient
    let availableRooms = [];
    if (agendaData.trainingRecipientId) {
      availableRooms = await prisma.rooms.findMany({
        where: {
          trainingRecipientId: agendaData.trainingRecipientId,
          training_recipient: own,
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
