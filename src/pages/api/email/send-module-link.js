import prisma from '../../../lib/prisma';
import { finishEmailUsage } from '../../../lib/usage/usageLogger';
import { sendModuleLink, isValidEmail } from '../../../lib/email';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { answerResults, logText, sendFailure } from '../../../lib/email/sendResults';
import { reserveEmailSend } from '../../../lib/features/subscriptionService';
import { id, listOf, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { findOwnEvent, MAX_PEOPLE_PER_REQUEST, projectLinks, shortText } from '../../../lib/projects/ownProject';
import { safeHttpUrl } from '../../../lib/email/safeHtml';

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        eventId: id('The session\'s number'),
        participantIds: listOf('The list of people', text('a person\'s number', { max: 64 }), { max: MAX_PEOPLE_PER_REQUEST }),
        moduleTitle: text('The title of the module'),
        activityTitle: text('The title of the activity'),
        moduleUrl: text('The module link'),
      },
    },
  },
  POST: async (req, res) => {
    const { eventId } = req.body;

    // Titles are text from the sender; the link must be a web address
    const moduleTitle = shortText(req.body.moduleTitle);
    const activityTitle = shortText(req.body.activityTitle);
    const moduleUrl = safeHttpUrl(req.body.moduleUrl);

    if (!moduleTitle || !activityTitle) {
      return res.status(400).json({ message: 'The title of the module or of the activity is missing' });
    }

    if (!moduleUrl) {
      return res.status(400).json({ message: 'The module link must be a web address starting with http or https' });
    }

    // Fetch event with participants and project details, inside the signed-in organization only
    const event = await findOwnEvent({
      db: prisma,
      orgContext: req.orgContext,
      eventId,
      // Attendees must be enrolled in the event's project and not removed
      include: projectId => ({
        project: {
          include: {
            sub_organization: {
              include: {
                organization: true
              }
            }
          }
        },
        event_attendees: projectLinks({ projectId, orgContext: req.orgContext }).eventAttendees
      })
    });

    if (!event) {
      return res.status(404).json({ message: 'Event not found' });
    }

    // Get organization logo URL from the event data
    const organizationLogoUrl = event?.project?.sub_organization?.organization?.logo_url;

    if (!event.event_attendees || event.event_attendees.length === 0) {
      return res.status(400).json({ message: 'No participants found for this event' });
    }

    // Only to those who were chosen. Nobody chosen is nobody, and not everybody at the session
    const chosen = new Set(req.body.participantIds);
    const attendeesToSend = event.event_attendees.filter(attendee => chosen.has(attendee.enrollee?.participant?.id));

    if (attendeesToSend.length === 0) {
      return res.status(400).json({ message: 'No valid participants found to send to' });
    }

    // Check email limit, always against the signed-in organization
    const orgId = req.orgContext.organizationId;
    // The emails are reserved first, and the monthly limit is checked with them counted, so requests
    // arriving at the same moment cannot pass it together. When that cannot be done, nothing is sent.
    const reservation = await reserveEmailSend({
      action: 'send_module_link',
      organizationId: req.orgContext.organizationId,
      userId: req.orgContext?.userId,
      projectId: event.project?.id || null,
      // Only attendees with a usable address get an email
      emails: attendeesToSend.filter(attendee => isValidEmail(attendee.enrollee?.participant?.email)).length
    });
    if (!reservation.allowed) return res.status(reservation.status).json(reservation.body);
    const usage = reservation.usage;

    const emailResults = [];

    // Send emails to selected participants using centralized email service
    for (const eventAttendee of attendeesToSend) {
      const participant = eventAttendee.enrollee.participant;

      if (!participant?.email || !isValidEmail(participant.email)) {
        emailResults.push({
          participantId: participant?.id,
          participantName: `${participant?.firstName || ''} ${participant?.lastName || ''}`.trim(),
          error: 'No valid email address',
          status: 'skipped'
        });
        continue;
      }

      // A send that throws counts as failed, so the usage row and the log are still corrected below
      let result;
      try {
        result = await sendModuleLink({
          participant: {
            id: participant.id,
            email: participant.email,
            firstName: participant.firstName,
            lastName: participant.lastName
          },
          moduleTitle,
          activityTitle,
          moduleUrl,
          projectName: event.project?.title || 'Training Project',
          eventTitle: event.title,
          organizationLogoUrl
        });
      } catch (sendError) {
        result = { success: false, error: { message: 'Email service error' } };
      }

      if (result.success) {
        emailResults.push({
          participantId: participant.id,
          participantEmail: participant.email,
          participantName: `${participant.firstName} ${participant.lastName}`,
          emailId: result.emailId,
          status: 'sent'
        });
      } else {
        emailResults.push({
          participantId: participant.id,
          participantEmail: participant.email,
          participantName: `${participant.firstName} ${participant.lastName}`,
          ...sendFailure(result.error),
          status: 'failed'
        });
      }
    }

    const successCount = emailResults.filter(result => result.status === 'sent').length;
    const failureCount = emailResults.filter(result => result.status === 'failed').length;
    const skippedCount = emailResults.filter(result => result.status === 'skipped').length;

    const userId = req.orgContext?.userId;
    // Correct the usage row to what was really sent (awaited)
    if (usage) await finishEmailUsage({ id: usage.id, emailsSent: successCount, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });

    // Log individual emails (awaited; a failed log does not fail the send)
    const subOrgId = event.project.sub_organizationId;
    if (subOrgId) {
      await logEmailsNow(emailResults.filter(r => r.participantEmail).map(r => ({
        sub_organizationId: subOrgId,
        recipientEmail: r.participantEmail,
        recipientName: r.participantName,
        recipientType: 'participant',
        subject: `Module: ${moduleTitle} - ${activityTitle}`,
        emailType: 'module_link',
        status: r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed',
        errorMessage: logText(r),
        resendEmailId: r.emailId || null,
        projectId: event?.project?.id || null,
        projectTitle: event?.project?.title || null,
        eventId: event.id,
        participantId: r.participantId ? String(r.participantId) : null,
        sentByUserId: userId || null,
      })));
    }

    res.status(200).json({
      message: `Module link sent to ${successCount} participant(s)`,
      results: answerResults(emailResults),
      summary: {
        totalParticipants: attendeesToSend.length,
        emailsSent: successCount,
        emailsFailed: failureCount,
        emailsSkipped: skippedCount
      }
    });
  }
});
