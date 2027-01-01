import prisma from '../../../lib/prisma';
import { finishEmailUsage } from '../../../lib/usage/usageLogger';
import {
  isValidEmail,
  delay,
  sendSurvey
} from '../../../lib/email';
import { reserveEmailSend } from '../../../lib/features/subscriptionService';
import { logEachEmail } from '../../../lib/email/emailLogger';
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
    const subOrgId = project?.sub_organizationId || subOrganizationForNew(req.orgContext);
    const emailLog = logEachEmail();
    // With the person's own id for the log, never an id from the request
    const keep = (r, personId) => {
      emailResults.push(r);
      emailLog.add({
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
        participantId: personId ? String(personId) : null,
        sentByUserId: userId || null,
      });
    };

    // Named, but not or no longer in this project: no email, reported as skipped
    for (const person of context.notInProject) {
      keep({
        participantId: context.rowIdFor(person),
        participantName: `${person.firstName || ''} ${person.lastName || ''}`.trim(),
        error: 'No longer in this project',
        status: 'skipped'
      }, person.id);
    }

    for (const person of people) {
      const participantName = `${person.firstName || ''} ${person.lastName || ''}`.trim();
      const rowId = context.rowIdFor(person);

      if (!person.email) {
        keep({
          participantId: rowId,
          participantName,
          error: 'No email address',
          status: 'skipped'
        }, person.id);
        continue;
      }

      // Validate email
      if (!isValidEmail(person.email)) {
        keep({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          error: 'Invalid email address',
          status: 'skipped'
        }, person.id);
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

        if (result.success) {
          keep({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            emailId: result.emailId,
            status: 'sent'
          }, person.id);
        } else {
          keep({
            participantId: rowId,
            participantEmail: person.email,
            participantName,
            ...sendFailure(result.error),
            status: 'failed'
          }, person.id);
        }
      } catch (emailError) {
        keep({
          participantId: rowId,
          participantEmail: person.email,
          participantName,
          ...sendStopped(emailError),
          status: 'failed'
        }, person.id);
      }

      // Rate limiting delay
      await delay(RATE_LIMIT_DELAY);
    }

    const successCount = emailResults.filter(result => result.status === 'sent').length;
    const failureCount = emailResults.filter(result => result.status === 'failed').length;
    const skippedCount = emailResults.filter(result => result.status === 'skipped').length;

    // Correct the usage row to what was really sent (awaited)
    if (usage) {
      await finishEmailUsage({ id: usage.id, emailsSent: successCount, errorCode: failureCount > 0 ? 'PARTIAL_FAILURE' : null });
    }

    await emailLog.written();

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
