import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import {
  isValidEmail,
  cleanEmail,
  sendCalendarInvite,
  formatRecipientName
} from '../../../lib/email';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { findOwnProject, findOwnEvent, findInviteRecipient, projectLinks } from '../../../lib/projects/ownProject';
import { safeHttpUrl, oneLine } from '../../../lib/email/safeHtml';
import { startEmailUsage, finishEmailUsage } from '../../../lib/usage/usageLogger';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { projectId, eventId, participantEmail, includeMeetingLink = true } = req.body;

    if (!projectId || !eventId) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: projectId, eventId'
      });
    }

    if (!participantEmail || !isValidEmail(participantEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email address. Please ensure a valid email is configured.',
        field: 'participantEmail'
      });
    }

    // The project and the event are looked up inside the signed-in organization only
    const project = await findOwnProject({
      db: prisma,
      orgContext: req.orgContext,
      projectId,
      select: {
        id: true,
        title: true,
        sub_organizationId: true,
        sub_organization: { select: { title: true } }
      }
    });

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const event = await findOwnEvent({
      db: prisma,
      orgContext: req.orgContext,
      eventId,
      projectId: project.id,
      // Groups of this project and instructors of this organization only
      include: projectId => {
        const links = projectLinks({ projectId, orgContext: req.orgContext });
        return {
          course: true,
          event_groups: links.eventGroups,
          event_instructors: links.eventInstructors
        };
      }
    });

    if (!event) {
      return res.status(404).json({ message: 'Event not found' });
    }

    // The recipient comes from the project's records; the address in the request only finds the record
    const recipient = await findInviteRecipient({
      db: prisma,
      orgContext: req.orgContext,
      projectId: project.id,
      eventId: event.id,
      email: participantEmail
    });

    if (!recipient || !isValidEmail(recipient.email)) {
      return res.status(400).json({
        success: false,
        message: 'This person is not a participant or an instructor of this project.',
        field: 'participantEmail'
      });
    }

    const cleanedEmail = cleanEmail(recipient.email);
    const recipientName = formatRecipientName(recipient.firstName, recipient.lastName);

    // Check email limit
    const limitCheck = await enforceResourceLimit(req.orgContext.organizationId, RESOURCES.EMAILS_PER_MONTH, 1);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // The usage row is written before sending, so the limit holds even if this request is cut off.
    // If it cannot be written, nothing is sent.
    let usage;
    try {
      usage = await startEmailUsage({
        action: 'send_single_calendar_invite',
        organizationId: req.orgContext.organizationId,
        userId: req.orgContext?.userId,
        projectId: project.id,
        emails: 1
      });
    } catch (error) {
      console.error('Email usage could not be recorded:', error?.code || error?.name || 'error');
      return res.status(503).json({ success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' });
    }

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

    // Create event description
    let description = '';
    if (event.course) {
      description += `Course: ${event.course.title}\n\n`;
    }
    if (event.description) {
      description += `Description: ${event.description}\n\n`;
    }
    if (groupNames.length > 0) {
      description += `Groups: ${groupNames.join(', ')}\n\n`;
    }
    if (meetingLink) {
      description += `Join Meeting: ${meetingLink}\n\n`;
    }

    // Get location from event
    const eventLocation = event.location || event.extendedProps?.location || null;
    const eventTimezone = event.timezone || 'UTC';

    // Prepare calendar event data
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

    const organizerName = instructorName || project.sub_organization?.title || 'EDBAHN Training';
    const projectTitle = project.title || 'Training Project';

    // Send calendar invite using centralized email service
    const result = await sendCalendarInvite({
      event: calendarEvent,
      recipient: {
        email: cleanedEmail,
        firstName: recipient.firstName,
        lastName: recipient.lastName
      },
      projectTitle,
      organizerName,
      groupName: groupNames.length > 0 ? groupNames.join(', ') : null
    });

    // Correct the usage row to what was really sent, then log the email (both awaited)
    await finishEmailUsage({ id: usage.id, emailsSent: result.success ? 1 : 0 });

    const emailLogData = {
      sub_organizationId: project.sub_organizationId,
      recipientEmail: cleanedEmail,
      recipientName: recipientName,
      recipientType: recipient.type,
      subject: oneLine(`Training Session: ${calendarEvent.title} | ${projectTitle}`),
      emailType: 'calendar_invite',
      projectId: project.id,
      projectTitle,
      eventId: event.id,
      sentByUserId: req.orgContext?.userId || null,
    };

    if (!result.success) {
      console.error('Email send error:', result.error?.code || 'unknown');

      await logEmailsNow([{ ...emailLogData, status: 'failed', errorMessage: result.error?.message || 'Email service error' }]);

      // Provide user-friendly error messages
      let userMessage = `Failed to send calendar invite to ${recipientName}.`;

      if (result.error?.code === 'INVALID_EMAIL') {
        userMessage = `Invalid email address for ${recipientName}. Please verify the email is correct.`;
      } else if (result.error?.code === 'RATE_LIMIT_EXCEEDED') {
        userMessage = 'Too many emails sent. Please wait a moment and try again.';
      }

      return res.status(400).json({
        success: false,
        message: userMessage,
        email: cleanedEmail
      });
    }

    await logEmailsNow([{ ...emailLogData, status: 'sent', resendEmailId: result.emailId || null }]);

    res.status(200).json({
      success: true,
      message: `Calendar invite sent to ${recipientName} (${cleanedEmail})`,
      emailId: result.emailId
    });

  }
});
