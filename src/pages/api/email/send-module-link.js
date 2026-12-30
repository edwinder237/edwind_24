import prisma from '../../../lib/prisma';
import { startEmailUsage, finishEmailUsage } from '../../../lib/usage/usageLogger';
import { sendModuleLink, isValidEmail } from '../../../lib/email';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { createHandler } from '../../../lib/api/createHandler';
import { findOwnEvent, projectLinks, shortText } from '../../../lib/projects/ownProject';
import { safeHttpUrl } from '../../../lib/email/safeHtml';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { eventId } = req.body;
    const participantIds = Array.isArray(req.body.participantIds) ? req.body.participantIds : [];

    // Titles are text from the sender; the link must be a web address
    const moduleTitle = shortText(req.body.moduleTitle);
    const activityTitle = shortText(req.body.activityTitle);
    const moduleUrl = safeHttpUrl(req.body.moduleUrl);

    if (!eventId || !moduleTitle || !req.body.moduleUrl || !activityTitle) {
      return res.status(400).json({ message: 'Event ID, module title, module URL, and activity title are required' });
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

    // Filter attendees if participantIds is provided
    let attendeesToSend = event.event_attendees;
    if (participantIds && participantIds.length > 0) {
      // Participant ids are compared as text: they are not numbers
      const participantIdSet = new Set(participantIds.map(id => String(id)));

      attendeesToSend = event.event_attendees.filter(attendee => {
        const participantId = attendee.enrollee?.participant?.id;
        return participantId && participantIdSet.has(String(participantId));
      });
    }

    if (attendeesToSend.length === 0) {
      return res.status(400).json({ message: 'No valid participants found to send to' });
    }

    // Check email limit, always against the signed-in organization
    const orgId = req.orgContext.organizationId;
    const limitCheck = await enforceResourceLimit(orgId, RESOURCES.EMAILS_PER_MONTH, attendeesToSend.length);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // The usage row is written before sending, so the limit holds even if this request is cut off.
    // If it cannot be written, nothing is sent.
    let usage = null;
    try {
      usage = await startEmailUsage({
        action: 'send_module_link',
        organizationId: req.orgContext.organizationId,
        userId: req.orgContext?.userId,
        projectId: event.project?.id || null,
        emails: attendeesToSend.length
      });
    } catch (error) {
      console.error('Email usage could not be recorded:', error?.code || error?.name || 'error');
      return res.status(503).json({ success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' });
    }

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
          error: result.error?.message || 'Email service error',
          status: 'failed'
        });
      }
    }

    const successCount = emailResults.filter(result => result.status === 'sent').length;
    const failureCount = emailResults.filter(result => result.status === 'failed').length;
    const skippedCount = emailResults.filter(result => result.status === 'skipped').length;

    const userId = req.orgContext?.userId;
    // Correct the usage row to what was really sent (awaited)
    await finishEmailUsage({ id: usage.id, emailsSent: successCount, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });

    // Log individual emails (awaited; a failed log does not fail the send)
    const subOrgId = req.orgContext?.subOrganizationIds?.[0];
    if (subOrgId) {
      await logEmailsNow(emailResults.filter(r => r.participantEmail).map(r => ({
        sub_organizationId: subOrgId,
        recipientEmail: r.participantEmail,
        recipientName: r.participantName,
        recipientType: 'participant',
        subject: `Module: ${moduleTitle} - ${activityTitle}`,
        emailType: 'module_link',
        status: r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed',
        errorMessage: r.error || null,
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
      results: emailResults,
      summary: {
        totalParticipants: attendeesToSend.length,
        emailsSent: successCount,
        emailsFailed: failureCount,
        emailsSkipped: skippedCount
      }
    });
  }
});
