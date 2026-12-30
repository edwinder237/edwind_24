import prisma from '../../../lib/prisma';
import { startEmailUsage, finishEmailUsage } from '../../../lib/usage/usageLogger';
import {
  isValidEmail,
  delay,
  sendCredentials
} from '../../../lib/email';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { createHandler } from '../../../lib/api/createHandler';
import { loadBatchEmailContext, selectedToolAccesses } from '../../../lib/projects/emailRecipients';

const RATE_LIMIT_DELAY = 600;

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { credentials } = req.body;

    if (!credentials || !Array.isArray(credentials) || credentials.length === 0) {
      return res.status(400).json({ message: 'Credentials array is required' });
    }

    // The request names the people; who they are and which credentials they hold is read from the database
    const context = await loadBatchEmailContext({
      db: prisma,
      orgContext: req.orgContext,
      body: req.body,
      withToolAccesses: true
    });
    if (context.error) {
      return res.status(context.error.status).json({ message: context.error.message });
    }

    const { people, project, projectName } = context;

    // Check email limit
    const limitCheck = await enforceResourceLimit(req.orgContext.organizationId, RESOURCES.EMAILS_PER_MONTH, people.length);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // The usage row is written before sending, so the limit holds even if this request is cut off.
    // If it cannot be written, nothing is sent.
    let usage = null;
    try {
      usage = people.length > 0 ? await startEmailUsage({
        action: 'send_credentials_batch',
        organizationId: req.orgContext.organizationId,
        userId: req.orgContext?.userId,
        projectId: project?.id || null,
        emails: people.length
      }) : null;
    } catch (error) {
      console.error('Email usage could not be recorded:', error?.code || error?.name || 'error');
      return res.status(503).json({ success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' });
    }

    const emailResults = [];
    // The person behind each result, by position: the log uses the person's own id, never an id from the request
    const personIds = [];

    for (const person of people) {
      const participantName = `${person.firstName || ''} ${person.lastName || ''}`.trim();
      const rowId = context.rowIdFor(person);

      if (!person.email) {
        personIds.push(person.id);
        emailResults.push({
          participantId: rowId,
          participantName,
          error: 'No email address',
          status: 'skipped'
        });
        continue;
      }

      // Validate email
      if (!isValidEmail(person.email)) {
        personIds.push(person.id);
        emailResults.push({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          error: 'Invalid email address',
          status: 'skipped'
        });
        continue;
      }

      const participantCredentials = selectedToolAccesses(person.toolAccesses, credentials);

      if (participantCredentials.length === 0) {
        personIds.push(person.id);
        emailResults.push({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          error: 'No matching credentials',
          status: 'skipped'
        });
        continue;
      }

      try {
        // Use centralized sendCredentials function
        const result = await sendCredentials({
          participant: {
            id: person.id,
            email: person.email,
            firstName: person.firstName,
            lastName: person.lastName
          },
          credentials: participantCredentials,
          projectName,
          organizationLogoUrl: context.organization.logoUrl,
          instructorEmail: context.instructor?.email || null
        });

        // Rate limiting delay
        await delay(RATE_LIMIT_DELAY);

        if (result.success) {
          personIds.push(person.id);
          emailResults.push({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            credentialsCount: participantCredentials.length,
            emailId: result.emailId,
            status: 'sent'
          });
        } else {
          personIds.push(person.id);
          emailResults.push({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            credentialsCount: participantCredentials.length,
            error: result.error?.message || 'Email service error',
            status: 'failed'
          });
        }
      } catch (emailError) {
        personIds.push(person.id);
        emailResults.push({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          credentialsCount: participantCredentials.length,
          error: 'Email service error',
          status: 'failed'
        });
      }
    }

    const successCount = emailResults.filter(result => result.status === 'sent').length;
    const failureCount = emailResults.filter(result => result.status === 'failed').length;
    const skippedCount = emailResults.filter(result => result.status === 'skipped').length;

    // Correct the usage row to what was really sent (awaited)
    if (usage) {
      await finishEmailUsage({ id: usage.id, emailsSent: successCount, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });
    }

    // Log individual emails (awaited; a failed log does not fail the send)
    const subOrgId = project?.sub_organizationId || req.orgContext?.subOrganizationIds?.[0];
    if (subOrgId) {
      await logEmailsNow(emailResults.map((r, index) => ({ ...r, personId: personIds[index] })).filter(r => r.participantEmail).map(r => ({
        sub_organizationId: subOrgId,
        recipientEmail: r.participantEmail,
        recipientName: r.participantName,
        recipientType: 'participant',
        subject: `Access Credentials - ${r.participantName}`,
        emailType: 'credentials',
        status: r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed',
        errorMessage: r.error || null,
        resendEmailId: r.emailId || null,
        projectId: project?.id || null,
        projectTitle: projectName || null,
        participantId: r.personId ? String(r.personId) : null,
        sentByUserId: req.orgContext?.userId || null,
      })));
    }

    res.status(200).json({
      message: `Email sending completed: ${successCount} sent, ${failureCount} failed, ${skippedCount} skipped`,
      results: emailResults,
      summary: {
        totalParticipants: context.requestedCount,
        emailsSent: successCount,
        emailsFailed: failureCount,
        emailsSkipped: skippedCount,
        credentialTypes: credentials.length
      }
    });
  }
});
