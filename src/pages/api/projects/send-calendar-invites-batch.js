import { id, key, listOf, optional, yesNo } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { EVENT_NAMES, withOwnNames } from '../../../lib/projects/projectAnswer';
import { finishEmailUsage } from '../../../lib/usage/usageLogger';
import {
  isValidEmail,
  cleanEmail,
  sendWithRetry,
  delay,
  generateSingleEventICS,
  createICSAttachment,
  createEventDescription,
  generateEventInviteTemplate,
  EMAIL_SENDERS
} from '../../../lib/email';
import { reserveEmailSend } from '../../../lib/features/subscriptionService';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { answerResults, logText, sendFailure, sendStopped } from '../../../lib/email/sendResults';
import { findOwnEvent, MAX_PEOPLE_PER_REQUEST, projectLinks } from '../../../lib/projects/ownProject';
import { safeHttpUrl, oneLine } from '../../../lib/email/safeHtml';

// Rate limiting configuration
const RATE_LIMIT_DELAY = 600;

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        eventId: id('The session\'s number'),
        projectId: optional(id('The project\'s number')),
        // Who of the session gets one. Without a list: everybody
        participantIds: optional(listOf('The list of people', key('a person\'s number'), { max: MAX_PEOPLE_PER_REQUEST }), { empty: [] }),
        includeMeetingLink: optional(yesNo('Whether the meeting link is in it')),
      },
    },
  },
  POST: async (req, res) => {
    const { projectId, eventId, includeMeetingLink = true, participantIds } = req.body;

    // An empty list is nobody, and never everybody
    if (participantIds?.length === 0) throw new ValidationError('Nobody was chosen');

    // The event is looked up inside the signed-in organization only, with its attendees.
    // When the request names a project, the event must belong to it.
    const event = withOwnNames(await findOwnEvent({
      db: prisma,
      orgContext: req.orgContext,
      eventId,
      projectId,
      // A link alone is not enough: attendees must be enrolled in the event's project and not removed,
      // groups must be groups of that project, instructors must belong to this organization
      include: eventProjectId => {
        const links = projectLinks({ projectId: eventProjectId, orgContext: req.orgContext });
        return {
          project: {
            select: {
              id: true,
              title: true,
              sub_organizationId: true,
              sub_organization: { select: { title: true } }
            }
          },
          course: EVENT_NAMES.course,
          event_groups: links.eventGroups,
          event_instructors: links.eventInstructors,
          event_attendees: links.eventAttendees
        };
      }
    }), req.orgContext.subOrganizationIds);

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    if (!event.event_attendees || event.event_attendees.length === 0) {
      return res.status(400).json({ success: false, message: 'No participants assigned to this event' });
    }

    const project = event.project;

    // Prepare event data
    const startDate = new Date(event.start);
    const endDate = event.end ? new Date(event.end) : new Date(startDate.getTime() + 60 * 60 * 1000);

    // Get group names for this event
    const groupNames = event.event_groups?.map(eg => eg.groups?.groupName).filter(Boolean) || [];

    // Get instructor name
    const firstInstructor = event.event_instructors?.[0]?.instructor;
    const instructorName = firstInstructor
      ? `${firstInstructor.firstName} ${firstInstructor.lastName}`.trim()
      : null;

    // Get meeting link
    const meetingLink = includeMeetingLink ? safeHttpUrl(event.meetingLink) : null;

    // Get location from event or extendedProps
    const eventLocation = event.location || event.extendedProps?.location || null;

    // Get timezone from event
    const eventTimezone = event.timezone || 'UTC';

    // Create event description using centralized helper
    const description = createEventDescription(
      { ...event, course: event.course },
      { groupNames, meetingLink, includeMeetingLink }
    );

    const calendarEvent = {
      title: event.title || 'Training Event',
      description,
      startTime: startDate,
      endTime: endDate,
      location: includeMeetingLink ? (eventLocation || meetingLink) : (eventLocation || 'TBD'),
      course: event.course?.title || null,
      meetingLink,
      instructorName,
      timezone: eventTimezone
    };

    const organizerName = instructorName || project?.sub_organization?.title || 'EDBAHN Training';
    const finalProjectTitle = project?.title || 'Training Project';

    // Only those who were chosen
    let attendeesToSend = event.event_attendees;
    const invalidEmailRecipients = [];

    if (participantIds) {
      attendeesToSend = event.event_attendees.filter(attendee => participantIds.includes(attendee.enrollee?.participant?.id));
    }

    if (attendeesToSend.length === 0) {
      return res.status(400).json({ success: false, message: 'No valid participants found to send invites to' });
    }

    // The emails are reserved first, and the monthly limit is checked with them counted, so requests
    // arriving at the same moment cannot pass it together. When that cannot be done, nothing is sent.
    const reservation = await reserveEmailSend({
      action: 'send_calendar_invites_batch',
      organizationId: req.orgContext.organizationId,
      userId: req.orgContext?.userId,
      projectId: project.id,
      // Only attendees with a usable address get an email
      emails: attendeesToSend.filter(attendee => isValidEmail(attendee.enrollee?.participant?.email)).length
    });
    if (!reservation.allowed) return res.status(reservation.status).json(reservation.body);
    const usage = reservation.usage;

    // Send emails to selected participants
    const emailResults = [];

    for (const attendee of attendeesToSend) {
      const participant = attendee.enrollee?.participant;
      const participantName = participant ? `${participant.firstName || ''} ${participant.lastName || ''}`.trim() : 'Unknown';

      if (!participant?.email) {
        emailResults.push({
          participantId: participant?.id,
          participantName,
          error: 'No email address',
          status: 'skipped'
        });
        continue;
      }

      // Validate email format
      if (!isValidEmail(participant.email)) {
        invalidEmailRecipients.push({
          name: participantName,
          email: participant.email || '(no email)',
          type: 'participant'
        });
        emailResults.push({
          participantId: participant.id,
          participantName,
          error: 'Invalid email address',
          status: 'skipped'
        });
        continue;
      }

      try {
        const participantData = {
          email: cleanEmail(participant.email),
          firstName: participant.firstName || 'Participant',
          lastName: participant.lastName || ''
        };

        // Generate ICS using centralized generator
        const eventIcal = generateSingleEventICS(calendarEvent, participantData, organizerName);

        // Send email using centralized service with retry logic
        const emailResponse = await sendWithRetry({
          from: EMAIL_SENDERS.training,
          to: [participantData.email],
          subject: oneLine(`Training Session: ${calendarEvent.title} | ${finalProjectTitle}`),
          html: generateEventInviteTemplate({
            participantName: `${participant.firstName} ${participant.lastName}`,
            event: calendarEvent,
            projectTitle: finalProjectTitle,
            groupName: groupNames.length > 0 ? groupNames.join(', ') : null
          }),
          attachments: [createICSAttachment(eventIcal, calendarEvent.title)]
        });

        // Rate limiting delay
        await delay(RATE_LIMIT_DELAY);

        if (emailResponse.error) {
          emailResults.push({
            participantId: participant.id,
            participantEmail: participantData.email,
            participantName,
            ...sendFailure(emailResponse.error),
            status: 'failed'
          });
        } else {
          emailResults.push({
            participantId: participant.id,
            participantEmail: participantData.email,
            participantName,
            emailId: emailResponse.data?.id || emailResponse.id,
            status: 'sent'
          });
        }
      } catch (emailError) {
        emailResults.push({
          participantId: participant.id,
          participantEmail: participant.email,
          participantName,
          ...sendStopped(emailError),
          status: 'failed'
        });
      }
    }

    const successCount = emailResults.filter(r => r.status === 'sent').length;
    const failureCount = emailResults.filter(r => r.status === 'failed').length;
    const skippedCount = emailResults.filter(r => r.status === 'skipped').length;

    // Correct the usage row to what was really sent (awaited)
    if (usage) await finishEmailUsage({ id: usage.id, emailsSent: successCount, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });

    // Log individual emails (awaited; a failed log does not fail the send)
    const subOrgId = project.sub_organizationId;
    if (subOrgId) {
      await logEmailsNow(emailResults.filter(r => r.participantEmail).map(r => ({
        sub_organizationId: subOrgId,
        recipientEmail: r.participantEmail,
        recipientName: r.participantName,
        recipientType: 'participant',
        subject: oneLine(`Training Session: ${calendarEvent.title} | ${finalProjectTitle}`),
        emailType: 'calendar_invite',
        status: r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed',
        errorMessage: logText(r),
        resendEmailId: r.emailId || null,
        projectId: project.id,
        projectTitle: finalProjectTitle || null,
        eventId: event.id,
        participantId: r.participantId ? String(r.participantId) : null,
        sentByUserId: req.orgContext?.userId || null,
      })));
    }

    res.status(200).json({
      success: successCount > 0,
      message: `Calendar invites sent to ${successCount} participant(s)`,
      results: answerResults(emailResults),
      summary: {
        totalParticipants: attendeesToSend.length,
        emailsSent: successCount,
        emailsFailed: failureCount,
        emailsSkipped: skippedCount,
        invalidEmailRecipients: invalidEmailRecipients.length > 0 ? invalidEmailRecipients : undefined
      }
    });
  }
});
