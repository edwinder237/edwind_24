import prisma from "../../../../lib/prisma";
import { createHandler } from '../../../../lib/api/createHandler';
import { requireEvent } from '../../../../lib/api/orgGuards.js';
import { ownContent, ownOrNull, ownsRecord, readSubOrganizationIds, withOwn } from '../../../../lib/prisma/tenancy.js';
import { attendeesStillIn } from '../../../../lib/projects/projectMembers.js';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { eventId:id } = req.query;
    const eventId = parseInt(id, 10);

    if (!eventId || Number.isNaN(eventId)) {
      return res.status(400).json({ error: "Valid eventId is required" });
    }

    const subOrganizationIds = readSubOrganizationIds(req.orgContext);
    const ownGroup = { project: ownContent(subOrganizationIds) };

    // The event must belong to a project of the caller's organization
    const event = await requireEvent(req, eventId, {
      include: {
        project: {
          select: {
            id: true,
            title: true,
            training_recipient: { select: { id: true, name: true, sub_organizationId: true } },
          },
        },
        course: {
          select: {
            id: true,
            title: true,
            summary: true,
            sub_organizationId: true,
            course_participant_roles: {
              select:{
                role:{
                  select:{
                    id:true
                  }
                }
              }
            }
          },
        },
        event_attendees: {
          include: {
            enrollee: {
              select: {
                id: true,
                status: true,
                group:{
                  where: { group: ownGroup },
                  include: {
                    group: { // now the actual groups table
                      select: {
                        id: true,
                        groupName: true,
                        chipColor: true,
                      },
                    },
                  },
                },
                participant: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                    sub_organization: true,
                    role:{
                      select:{
                        id:true,
                        title:true,
                        sub_organizationId: true
                      }
                    }

                  },
                },
              },
            },
          },
        },
        event_groups: {
          where: { groups: ownGroup },
          include: {
            groups: {
              select: {
                id: true,
                groupName: true,
                chipColor: true,
              },
            },
          },
        },
        event_instructors: {
          include: {
            instructor: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    });

    // Shown only when they are the caller's organization's: the client, the course (an older event
    // can name another organization's) and an attendee's role (it belongs to the person's own record).
    const answer = {
      ...withOwn(event, ['course'], subOrganizationIds),
      project: withOwn(event.project, ['training_recipient'], subOrganizationIds),
      event_attendees: attendeesStillIn(event.event_attendees).map((attendee) => {
        if (!attendee.enrollee?.participant) return attendee;
        const { sub_organization: personOwner, ...person } = attendee.enrollee.participant;
        const role = ownsRecord(personOwner, subOrganizationIds) ? ownOrNull(person.role, subOrganizationIds) : null;
        return { ...attendee, enrollee: { ...attendee.enrollee, participant: { ...person, role } } };
      })
    };

    return res.status(200).json({ success: true, event: answer });
  }
});