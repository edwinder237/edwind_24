import prisma from '../../../lib/prisma';
import { finishEmailUsage } from '../../../lib/usage/usageLogger';
import {
  isValidEmail,
  delay,
  sendSurvey
} from '../../../lib/email';
import { reserveEmailSend } from '../../../lib/features/subscriptionService';
import { logEmailsNow } from '../../../lib/email/emailLogger';
import { answerResults, logText, sendFailure, sendStopped } from '../../../lib/email/sendResults';
import { optional, text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { subOrganizationForNew } from '../../../lib/prisma/tenancy.js';
import { loadBatchEmailContext, WHO_GETS_IT } from '../../../lib/projects/emailRecipients';
import { shortText } from '../../../lib/projects/ownProject';
import { safeHttpUrl } from '../../../lib/email/safeHtml';

const RATE_LIMIT_DELAY = 600;

export default createHandler({
  scope: 'org',
  accepts: {
    POST: {
      body: {
        ...WHO_GETS_IT,
        surveyUrl: text('The survey link'),
        surveyTitle: text('The title of the survey'),
        instructorName: optional(text('The instructor\'s name')),
      },
    },
  },
  POST: async (req, res) => {
    // The survey link is the sender's own; it must be a web address
    const surveyUrl = safeHttpUrl(req.body.surveyUrl);
    if (!surveyUrl) {
      return res.status(400).json({ message: 'The survey link must be a web address starting with http or https' });
    }

    const surveyTitle = shortText(req.body.surveyTitle);
    if (!surveyTitle) {
      return res.status(400).json({ message: 'The title of the survey is missing' });
    }

    // The request names the people; who they are is read from the database
    const context = await loadBatchEmailContext({
      db: prisma,
      orgContext: req.orgContext,
      body: req.body
    });
    if (context.error) {
      return res.status(context.error.status).json({ message: context.error.message });
    }

    const { people, project, projectName } = context;
    const userId = req.orgContext?.userId;

    // The instructor comes from the project's records; without a project, the sender's text is shown as text
    const instructorEmail = context.instructor?.email || null;
    const instructorName = context.instructor?.name || (project ? null : shortText(req.body.instructorName, 120));

    // The emails are reserved first, and the monthly limit is checked with them counted, so requests
    // arriving at the same moment cannot pass it together. When that cannot be done, nothing is sent.
    const reservation = await reserveEmailSend({
      action: 'send_survey_batch',
      organizationId: req.orgContext.organizationId,
      userId: req.orgContext?.userId,
      projectId: project?.id || null,
      // Only people with a usable address get an email
      emails: people.filter(person => isValidEmail(person.email)).length
    });
    if (!reservation.allowed) return res.status(reservation.status).json(reservation.body);
    const usage = reservation.usage;

    const emailResults = [];
    // The person behind each result, by position: the log uses the person's own id, never an id from the request
    const personIds = [];

    // Named, but not or no longer in this project: no email, reported as skipped
    for (const person of context.notInProject) {
      personIds.push(person.id);
      emailResults.push({
        participantId: context.rowIdFor(person),
        participantName: `${person.firstName || ''} ${person.lastName || ''}`.trim(),
        error: 'No longer in this project',
        status: 'skipped'
      });
    }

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

      try {
        const result = await sendSurvey({
          participant: {
            id: person.id,
            email: person.email,
            firstName: person.firstName,
            lastName: person.lastName
          },
          surveyUrl,
          surveyTitle,
          projectName,
          organizationLogoUrl: context.organization.logoUrl,
          organizationName: context.organization.name,
          instructorEmail,
          instructorName
        });

        // Rate limiting delay
        await delay(RATE_LIMIT_DELAY);

        if (result.success) {
          personIds.push(person.id);
          emailResults.push({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            emailId: result.emailId,
            status: 'sent'
          });
        } else {
          personIds.push(person.id);
          emailResults.push({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            ...sendFailure(result.error),
            status: 'failed'
          });
        }
      } catch (emailError) {
        personIds.push(person.id);
        emailResults.push({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          ...sendStopped(emailError),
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
    const subOrgId = project?.sub_organizationId || subOrganizationForNew(req.orgContext);
    if (subOrgId) {
      await logEmailsNow(emailResults.map((r, index) => ({ ...r, personId: personIds[index] })).filter(r => r.participantEmail).map(r => ({
        sub_organizationId: subOrgId,
        recipientEmail: r.participantEmail,
        recipientName: r.participantName,
        recipientType: 'participant',
        subject: `Survey: ${surveyTitle}`,
        emailType: 'survey',
        status: r.status === 'sent' ? 'sent' : r.status === 'skipped' ? 'skipped' : 'failed',
        errorMessage: logText(r),
        resendEmailId: r.emailId || null,
        projectId: project?.id || null,
        projectTitle: projectName || null,
        participantId: r.personId ? String(r.personId) : null,
        sentByUserId: userId || null,
      })));
    }

    res.status(200).json({
      message: `Survey emails completed: ${successCount} sent, ${failureCount} failed, ${skippedCount} skipped`,
      results: answerResults(emailResults),
      summary: {
        totalParticipants: context.requestedCount,
        emailsSent: successCount,
        emailsFailed: failureCount,
        emailsSkipped: skippedCount
      }
    });
  }
});
