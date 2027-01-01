import { anyRecord, id, listOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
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
import { findOwnProject, findProjectEvents, eventIdsFrom, countEventsLeftOut, NAMED_EVENTS, projectLinks } from '../../../lib/projects/ownProject';
import { EVENT_NAMES, withOwnNames } from '../../../lib/projects/projectAnswer';
import { projectClock } from '../../../lib/projects/projectClock.js';
import { safeHttpUrl, safeTimeZone, oneLine } from '../../../lib/email/safeHtml';
import { knownEmail } from '../../../utils/placeholderEmail';

// Longest text kept for one day's focus
const DAILY_FOCUS_MAX_LENGTH = 2000;

// Rate limiting configuration
const RATE_LIMIT_DELAY = 600; // 600ms to be safe (slightly more than 500ms)

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        projectId: id('The project\'s number'),
        events: NAMED_EVENTS,
        groupIds: optional(listOf('The list of groups', id('a group\'s number')), { empty: [] }),
        instructorEmails: optional(listOf('The list of instructors', text('an email address')), { empty: [] }),
        dailyFocusData: optional(anyRecord('The focus of the days')),
        includeMeetingLink: optional(yesNo('Whether the meeting link is in it')),
        customMeetingLink: optional(text('The meeting link')),
        timezone: optional(text('The time zone')),
      },
    },
  },
  POST: async (req, res) => {
    const { projectId, dailyFocusData, includeMeetingLink = true, groupIds = [] } = req.body;
    const instructorEmails = (req.body.instructorEmails ?? []).map(email => email.trim().toLowerCase());
    const timezone = safeTimeZone(req.body.timezone, 'UTC');

    // Require either groups or instructors to send to
    if (groupIds.length === 0 && instructorEmails.length === 0) {
      return res.status(400).json({ message: 'Missing required fields: at least one of groupIds or instructorEmails must be provided' });
    }

    // The request names the events; their content is read from the database below
    const eventIds = eventIdsFrom(req.body.events);
    if (!eventIds) {
      return res.status(400).json({ message: 'No events to send invites for' });
    }

    // A meeting link typed by the sender must be a web address
    let customMeetingLink = null;
    if (req.body.customMeetingLink) {
      customMeetingLink = safeHttpUrl(req.body.customMeetingLink);
      if (!customMeetingLink) {
        return res.status(400).json({ message: 'The meeting link must be a web address starting with http or https' });
      }
    }

    // A link alone is not enough: group members must be enrolled in this project and not removed,
    // groups must be groups of this project, instructors must belong to this organization
    const links = projectLinks({ projectId, orgContext: req.orgContext });

    // Fetch project details and groups with participants, inside the signed-in organization only
    const project = await findOwnProject({
      db: prisma,
      orgContext: req.orgContext,
      projectId,
      include: {
        project_settings: { select: { timezone: true } },
        sub_organization: {
          select: {
            title: true
          }
        },
        groups: groupIds.length > 0 ? {
          where: {
            id: { in: groupIds }
          },
          include: {
            participants: links.groupMembers
          }
        } : false,
        // Also fetch project instructors for instructor emails
        project_instructors: instructorEmails.length > 0 ? links.projectInstructors : false
      }
    });

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const projectTitle = project.title || 'Training Project';

    // Only events of this project are used, as they are stored
    const events = (await findProjectEvents({
      db: prisma,
      projectId: project.id,
      eventIds,
      include: {
        ...EVENT_NAMES,
        event_groups: links.eventGroups,
        event_instructors: links.eventInstructors
      }
    })).map((event) => withOwnNames(event, req.orgContext.subOrganizationIds));

    if (events.length === 0) {
      return res.status(400).json({ message: 'No events to send invites for' });
    }

    // Get all participants from selected groups
    const allParticipants = [];
    const invalidEmailRecipients = []; // Track recipients with invalid emails

    // Add participants from groups
    if (project.groups && Array.isArray(project.groups)) {
      project.groups.forEach(group => {
        group.participants.forEach(groupParticipant => {
          let participant = null;

          if (groupParticipant.participant?.participant) {
            participant = groupParticipant.participant.participant;
          } else if (groupParticipant.participant) {
            participant = groupParticipant.participant;
          }

          if (participant && participant.firstName && participant.lastName) {
            const recipientName = `${participant.firstName} ${participant.lastName}`.trim();

            // Validate email format
            if (!isValidEmail(participant.email)) {
              invalidEmailRecipients.push({
                name: recipientName,
                email: participant.email || '(no email)',
                groupName: group.groupName,
                type: 'participant'
              });
              return;
            }

            const cleanedEmail = cleanEmail(participant.email);
            // Avoid duplicates
            if (!allParticipants.find(p => p.email === cleanedEmail)) {
              allParticipants.push({
                email: cleanedEmail,
                firstName: participant.firstName,
                lastName: participant.lastName,
                groupName: group.groupName,
                isInstructor: false
              });
            }
          }
        });
      });
    }

    // Add instructors if instructorEmails were provided
    if (instructorEmails.length > 0 && project.project_instructors) {
      project.project_instructors.forEach(pi => {
        const instructor = pi.instructor;
        if (instructor && typeof instructor.email === 'string' && instructorEmails.includes(instructor.email.trim().toLowerCase())) {
          const recipientName = `${instructor.firstName || 'Instructor'} ${instructor.lastName || ''}`.trim();

          // Validate email format
          if (!isValidEmail(instructor.email)) {
            invalidEmailRecipients.push({
              name: recipientName,
              email: knownEmail(instructor.email) || '(no email)',
              groupName: null,
              type: 'instructor'
            });
            return;
          }

          const cleanedEmail = cleanEmail(instructor.email);
          // Avoid duplicates (instructor might also be a participant)
          if (!allParticipants.find(p => p.email === cleanedEmail)) {
            allParticipants.push({
              email: cleanedEmail,
              firstName: instructor.firstName || 'Instructor',
              lastName: instructor.lastName || '',
              groupName: null,
              isInstructor: true
            });
          }
        }
      });
    }

    if (allParticipants.length === 0) {
      const invalidList = invalidEmailRecipients.map(r => `${r.name} (${r.email})`).join(', ');
      return res.status(400).json({
        success: false,
        message: invalidEmailRecipients.length > 0
          ? `No valid email addresses found. The following recipients have invalid emails: ${invalidList}`
          : 'No recipients with valid email addresses found',
        invalidEmails: invalidEmailRecipients
      });
    }

    // Check email limit (one email per participant per event), always against the signed-in organization
    const totalEmailsToSend = allParticipants.length * events.length;
    // The emails are reserved first, and the monthly limit is checked with them counted, so requests
    // arriving at the same moment cannot pass it together. When that cannot be done, nothing is sent.
    const reservation = await reserveEmailSend({
      action: 'send_calendar_invites',
      organizationId: req.orgContext.organizationId,
      userId: req.orgContext?.userId,
      projectId: project.id,
      emails: totalEmailsToSend
    });
    if (!reservation.allowed) return res.status(reservation.status).json(reservation.body);
    const usage = reservation.usage;

    // Create calendar events data. The focus of a day is for the sessions of that day in the project's time zone
    const clock = projectClock(project.project_settings?.timezone);
    const calendarEvents = events.map(event => {
      const startDate = new Date(event.start);
      const endDate = event.end ? new Date(event.end) : null;
      const dateKey = clock.dayOf(startDate);
      // The day's focus is text from the sender: kept as text, with a length cap
      const focusText = dailyFocusData?.[dateKey];
      const dailyFocus = typeof focusText === 'string' ? focusText.slice(0, DAILY_FOCUS_MAX_LENGTH) : null;

      // Get group names for this event
      const eventGroups = event.event_groups || [];
      const groupNames = eventGroups.map(eventGroup => eventGroup.groups?.groupName).filter(Boolean);

      // Get instructor name from event
      const eventInstructors = event.event_instructors || [];
      const firstInstructor = eventInstructors[0]?.instructor;
      const instructorName = firstInstructor
        ? `${firstInstructor.firstName} ${firstInstructor.lastName}`.trim()
        : null;

      // Use custom meeting link if provided, otherwise use event's existing meeting link
      const meetingLink = includeMeetingLink
        ? (customMeetingLink || safeHttpUrl(event.meetingLink))
        : null;

      // Get room information
      const room = event.room || null;
      const roomLocation = room ? `${room.name}${room.location ? ` - ${room.location}` : ''}` : null;

      // Determine location: prefer room, then event location, then meeting link
      let eventLocation = 'TBD';
      if (roomLocation) {
        eventLocation = roomLocation;
      } else if (event.location) {
        eventLocation = event.location;
      } else if (includeMeetingLink && meetingLink) {
        eventLocation = meetingLink;
      }

      return {
        title: event.title || 'Training Event',
        description: createEventDescription(
          { ...event, room },
          { dailyFocus, groupNames, meetingLink, includeMeetingLink }
        ),
        startTime: startDate,
        endTime: endDate || new Date(startDate.getTime() + 60 * 60 * 1000), // Default 1 hour if no end time
        location: eventLocation,
        course: event.course?.title || null,
        meetingLink: meetingLink,
        instructorName: instructorName,
        room: room,
        // Use event-specific timezone, or fall back to project timezone
        // Check for both null and empty string
        timezone: (event.timezone && event.timezone.trim()) || timezone
      };
    });

    // Send individual calendar event invites to each participant
    const inviteResults = [];
    
    for (const participant of allParticipants) {
      const participantResults = [];
      
      // Send separate invitation for each event
      for (const event of calendarEvents) {
        try {
          const organizerName = event.instructorName || project.sub_organization?.title || 'EDBAHN Training';
          const eventIcal = generateSingleEventICS(event, participant, organizerName);

          // Send individual event invitation with retry logic for rate limits
          const emailResponse = await sendWithRetry({
            from: EMAIL_SENDERS.training,
            to: [participant.email],
            subject: oneLine(`Training Session: ${event.title} | ${projectTitle}`),
            html: generateEventInviteTemplate({
              participantName: `${participant.firstName} ${participant.lastName}`,
              event,
              projectTitle,
              groupName: participant.groupName
            }),
            attachments: [createICSAttachment(eventIcal, event.title)]
          });

          // Rate limiting delay - wait before next email
          await delay(RATE_LIMIT_DELAY);

          // Check if Resend returned an error
          if (emailResponse.error) {
            const errorInfo = emailResponse.error;
            participantResults.push({
              eventTitle: event.title,
              status: 'failed',
              ...sendFailure(errorInfo),
              errorCode: errorInfo.code || errorInfo.statusCode || null,
              isRateLimited: errorInfo.code === 'RATE_LIMIT_EXCEEDED' || errorInfo.statusCode === 429
            });
          } else {
            participantResults.push({
              eventTitle: event.title,
              status: 'sent',
              emailId: emailResponse.data?.id || emailResponse.id
            });
          }
          
        } catch (error) {
          participantResults.push({
            eventTitle: event.title,
            status: 'failed',
            ...sendStopped(error)
          });
        }
      }
      
      const successCount = participantResults.filter(r => r.status === 'sent').length;
      const failureCount = participantResults.filter(r => r.status === 'failed').length;
      
      inviteResults.push({
        email: participant.email,
        name: `${participant.firstName} ${participant.lastName}`,
        groupName: participant.groupName,
        eventsCount: calendarEvents.length,
        successfulInvites: successCount,
        failedInvites: failureCount,
        eventResults: participantResults,
        status: failureCount === 0 ? 'sent' : (successCount === 0 ? 'failed' : 'partial')
      });
    }

    const successCount = inviteResults.filter(r => r.status === 'sent').length;
    const failureCount = inviteResults.filter(r => r.status === 'failed').length;
    const partialCount = inviteResults.filter(r => r.status === 'partial').length;

    // Check for rate limit errors across all results
    const rateLimitErrors = inviteResults.flatMap(r =>
      r.eventResults?.filter(er => er.isRateLimited) || []
    );
    const hasRateLimitErrors = rateLimitErrors.length > 0;

    // Build detailed error summary for the frontend
    const errorSummary = {};
    inviteResults.forEach(r => {
      r.eventResults?.forEach(er => {
        if (er.status === 'failed' && er.error) {
          const errorKey = er.errorCode || 'UNKNOWN';
          if (!errorSummary[errorKey]) {
            errorSummary[errorKey] = { count: 0, message: er.error };
          }
          errorSummary[errorKey].count++;
        }
      });
    });

    // Correct the usage row to what was really sent (awaited)
    const totalEmailsSent = inviteResults.reduce((sum, r) => sum + (r.successfulInvites || 0), 0);
    const userId = req.orgContext?.userId;

    if (usage) await finishEmailUsage({ id: usage.id, emailsSent: totalEmailsSent, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });

    // Log individual emails (awaited; a failed log does not fail the send)
    const subOrgId = project.sub_organizationId;
    if (subOrgId) {
      const emailLogRecords = [];
      for (const r of inviteResults) {
        for (const er of (r.eventResults || [])) {
          emailLogRecords.push({
            sub_organizationId: subOrgId,
            recipientEmail: r.email,
            recipientName: r.name,
            recipientType: r.groupName ? 'participant' : 'instructor',
            subject: oneLine(`Training Session: ${er.eventTitle} | ${projectTitle}`),
            emailType: 'calendar_invite',
            status: er.status === 'sent' ? 'sent' : 'failed',
            errorMessage: logText(er),
            resendEmailId: er.emailId || null,
            projectId: project.id,
            projectTitle: projectTitle || null,
            sentByUserId: userId || null,
          });
        }
      }
      await logEmailsNow(emailLogRecords);
    }

    // Build response message
    let responseMessage = `Calendar invites processed: ${successCount} sent, ${failureCount} failed`;
    if (hasRateLimitErrors) {
      responseMessage += ' (rate limit reached - please wait and retry failed invites)';
    }
    if (invalidEmailRecipients.length > 0) {
      responseMessage += `. ${invalidEmailRecipients.length} recipient(s) skipped due to invalid email addresses.`;
    }

    res.status(200).json({
      success: successCount > 0,
      message: responseMessage,
      eventsLeftOut: countEventsLeftOut(req.body.events, events),
      results: inviteResults.map((result) => ({ ...result, eventResults: answerResults(result.eventResults || []) })),
      summary: {
        totalParticipants: allParticipants.length,
        totalEvents: calendarEvents.length,
        successCount,
        failureCount,
        partialCount,
        hasRateLimitErrors,
        rateLimitedCount: rateLimitErrors.length,
        skippedInvalidEmails: invalidEmailRecipients.length,
        invalidEmailRecipients: invalidEmailRecipients,
        errorSummary
      }
    });

  }
});
