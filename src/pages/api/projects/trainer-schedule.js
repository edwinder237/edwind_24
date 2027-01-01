import prisma from '../../../lib/prisma';
import { anyRecord, id, listOf, oneOf, optional, text, yesNo } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import {
  isValidEmail,
  cleanEmail,
  sendWithRetry,
  EMAIL_SENDERS
} from '../../../lib/email';
import { reserveEmailSend } from '../../../lib/features/subscriptionService';
import { findOwnProject, findProjectEvents, eventIdsFrom, countEventsLeftOut, NAMED_EVENTS, projectLinks } from '../../../lib/projects/ownProject';
import { finishEmailUsage } from '../../../lib/usage/usageLogger';
import { buildTrainerScheduleHtml, SCHEDULE_LANGUAGES } from '../../../lib/projects/trainerScheduleHtml';
import { makeSchedulePdf, PDF_BUDGET_MS } from '../../../lib/projects/schedulePdfJob';
import { ownLogoAsData } from '../../../lib/projects/pdfImages';
import { safeTimeZone } from '../../../lib/email/safeHtml';
import { logFailure } from '../../../lib/errors/errorLog.js';
import { DEFAULT_TIME_ZONE } from '../../../lib/constants.js';

// Most addresses one schedule email may go to (To, CC and BCC together)
const MAX_SCHEDULE_RECIPIENTS = 20;

// Longest subject line accepted from the sender
const MAX_SUBJECT_LENGTH = 200;

const addresses = (what) => optional(listOf(what, text('an email address')), { empty: [] });

/**
 * Unified trainer schedule API handler
 * Supports both preview and send actions
 *
 * POST /api/projects/trainer-schedule
 * Body: { action: 'preview' | 'send', ...params }
 */
export default createHandler({
  scope: 'org',

  accepts: {
    POST: {
      body: {
        action: optional(oneOf('What to do', ['preview', 'send'])),
        projectId: id('The project\'s number'),
        events: NAMED_EVENTS,
        dailyFocusData: optional(anyRecord('The focus of the days')),
        showLogo: optional(yesNo('Whether the logo is shown')),
        showFocusOfDay: optional(yesNo('Whether the focus of the day is shown')),
        showTimezone: optional(yesNo('Whether the time zone is shown')),
        timezone: optional(text('The time zone')),
        language: optional(oneOf('The language', SCHEDULE_LANGUAGES)),
        trainerEmails: addresses('The list of addresses'),
        ccEmails: addresses('The list of addresses for a copy'),
        bccEmails: addresses('The list of addresses for a hidden copy'),
        customSubject: optional(text('The subject')),
        includePdf: optional(yesNo('Whether the PDF is attached')),
      },
    },
  },

  POST: async (req, res) => {
    return req.body.action === 'send' ? handleSend(req, res) : handlePreview(req, res);
  }
});

/**
 * Build the schedule for a project of the signed-in organization.
 * The request names the project and the events; what is shown comes from the database.
 *
 * @returns {Promise<{ status: number, message: string }|{ html: string, params: Object, project: Object, eventsLeftOut: number }>}
 */
async function buildSchedule(req, emptyMessage) {
  const { projectId, dailyFocusData, showLogo, showFocusOfDay, showTimezone, language } = req.body;

  const eventIds = eventIdsFrom(req.body.events);
  if (!eventIds) {
    return { status: 400, message: emptyMessage };
  }

  // A link alone is not enough: group members and attendees must be enrolled in this
  // project and not removed, and groups must be groups of this project
  const links = projectLinks({ projectId, orgContext: req.orgContext });

  const project = await findOwnProject({
    db: prisma,
    orgContext: req.orgContext,
    projectId,
    include: {
      groups: {
        include: {
          participants: links.groupMembers
        }
      },
      // Include sub_organization -> organization to get the logo
      sub_organization: {
        select: {
          organization: {
            select: {
              logo_url: true
            }
          }
        }
      }
    }
  });

  if (!project) {
    return { status: 404, message: 'Project not found' };
  }

  const events = await findProjectEvents({
    db: prisma,
    projectId: project.id,
    eventIds,
    include: {
      course: true,
      event_groups: links.eventGroups,
      event_attendees: links.eventAttendees
    }
  });

  if (events.length === 0) {
    return { status: 400, message: emptyMessage };
  }

  // The email and its PDF show the same values
  const params = {
    projectTitle: project.title || 'Training Project',
    projectGroups: project.groups || [],
    organizationLogoUrl: project.sub_organization?.organization?.logo_url || null,
    events,
    dailyFocusData,
    showLogo: showLogo !== false,
    showFocusOfDay: showFocusOfDay !== false,
    showTimezone: showTimezone !== false,
    timezone: safeTimeZone(req.body.timezone, DEFAULT_TIME_ZONE),
    language: language ?? 'en'
  };

  return { html: buildTrainerScheduleHtml(params), params, project, eventsLeftOut: countEventsLeftOut(req.body.events, events) };
}

/**
 * Addresses typed by the sender: valid, lower-cased, without repeats.
 *
 * @returns {{ valid: string[], invalid: string[] }}
 */
function addressList(value) {
  const valid = [];
  const invalid = [];
  for (const entry of value ?? []) {
    if (isValidEmail(entry)) {
      const address = cleanEmail(entry);
      if (!valid.includes(address)) valid.push(address);
    } else {
      invalid.push(entry.slice(0, 100));
    }
  }
  return { valid, invalid };
}

/**
 * Handle preview action - generates HTML preview
 */
async function handlePreview(req, res) {
  try {
    const schedule = await buildSchedule(req, 'No events to preview');
    if (!schedule.html) {
      return res.status(schedule.status).json({ message: schedule.message });
    }

    res.status(200).json({
      success: true,
      html: schedule.html,
      eventsLeftOut: schedule.eventsLeftOut
    });

  } catch (error) {
    console.error('Error generating preview:', error?.name || 'error');
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
}

/**
 * Handle send action - sends email via Resend
 */
async function handleSend(req, res) {
  try {
    const { customSubject, includePdf = false } = req.body;

    // On this screen the sender types the addresses. They are checked, counted against
    // the organization's email limit, and capped.
    const to = addressList(req.body.trainerEmails);
    const cc = addressList(req.body.ccEmails);
    const bcc = addressList(req.body.bccEmails);

    if (to.valid.length + to.invalid.length === 0) {
      return res.status(400).json({ message: 'Nobody is named to send the schedule to' });
    }

    const invalidEmails = [...to.invalid, ...cc.invalid, ...bcc.invalid];
    if (invalidEmails.length > 0) {
      return res.status(400).json({
        message: `Invalid email addresses: ${invalidEmails.join(', ')}`
      });
    }

    // An address named in more than one of To, CC and BCC counts once
    const totalRecipients = new Set([...to.valid, ...cc.valid, ...bcc.valid]).size;
    if (totalRecipients > MAX_SCHEDULE_RECIPIENTS) {
      return res.status(400).json({
        message: `A schedule can be sent to at most ${MAX_SCHEDULE_RECIPIENTS} addresses at once`
      });
    }

    // The schedule itself comes from the signed-in organization's records
    const schedule = await buildSchedule(req, 'No events to send schedule for');
    if (!schedule.html) {
      return res.status(schedule.status).json({ message: schedule.message });
    }
    const emailHtml = schedule.html;
    const projectTitle = schedule.project.title || 'Training Project';

    // The emails are reserved first, and the monthly limit is checked with them counted, so requests
    // arriving at the same moment cannot pass it together. When that cannot be done, nothing is sent.
    const reservation = await reserveEmailSend({
      action: 'send_trainer_schedule',
      organizationId: req.orgContext.organizationId,
      userId: req.orgContext?.userId,
      projectId: schedule.project.id,
      emails: totalRecipients
    });
    if (!reservation.allowed) return res.status(reservation.status).json(reservation.body);
    const usage = reservation.usage;

    // Generate PDF attachment if requested
    let pdfAttachment = null;
    if (includePdf) {
      try {
        // The PDF loads nothing itself: the organization's own logo is fetched here, from its own
        // storage, and handed over as data; a worker thread redraws it and draws the PDF. A logo that is
        // not ours, or that cannot be fetched or redrawn, is left out. Fetching, redrawing and drawing
        // share one time budget; past it the email goes without the PDF.
        const started = Date.now();
        const { organizationLogoUrl, ...pdfParams } = schedule.params;
        const logoData = pdfParams.showLogo
          ? await ownLogoAsData({ logoUrl: organizationLogoUrl, organizationId: req.orgContext.organizationId })
          : null;
        const pdfBuffer = await makeSchedulePdf({ params: pdfParams, logoData }, { budgetMs: Math.max(500, PDF_BUDGET_MS - (Date.now() - started)) });
        pdfAttachment = {
          filename: `${projectTitle.replace(/[^a-zA-Z0-9]/g, '_')}_Schedule.pdf`,
          content: pdfBuffer
        };
      } catch (pdfError) {
        logFailure('Error generating PDF:', pdfError, req);
        // The email goes out without the PDF, and the answer says so (pdfAttached: false)
      }
    }

    const subject = customSubject?.trim()
      ? customSubject.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_SUBJECT_LENGTH)
      : `Training Schedule - ${projectTitle}`;

    // Send single email with all recipients using centralized service
    const emailResults = [];

    try {
      const emailConfig = {
        from: EMAIL_SENDERS.training,
        to: to.valid,
        subject,
        html: emailHtml
      };

      // Add PDF attachment if generated
      if (pdfAttachment) {
        emailConfig.attachments = [pdfAttachment];
      }

      // Add CC if provided
      if (cc.valid.length > 0) {
        emailConfig.cc = cc.valid;
      }

      // Add BCC if provided
      if (bcc.valid.length > 0) {
        emailConfig.bcc = bcc.valid;
      }

      const emailData = await sendWithRetry(emailConfig);

      if (emailData.error) {
        emailResults.push({
          email: to.valid.join(', '),
          status: 'failed',
          error: 'Email service error'
        });
      } else {
        emailResults.push({
          email: to.valid.join(', '),
          status: 'sent',
          emailId: emailData.data?.id || emailData.id
        });
      }
    } catch (error) {
      console.error('Failed to send schedule:', error?.name || 'error');
      emailResults.push({
        email: to.valid.join(', '),
        status: 'failed',
        error: 'Email service error'
      });
    }

    const successCount = emailResults.filter(r => r.status === 'sent').length;

    // Correct the usage row: every address counts when the email went out, none when it did not (awaited)
    if (usage) await finishEmailUsage({ id: usage.id, emailsSent: successCount > 0 ? totalRecipients : 0 });

    res.status(200).json({
      success: successCount > 0,
      message: successCount > 0
        ? `Schedule sent successfully to ${totalRecipients} recipient(s)`
        : 'Failed to send schedule',
      results: emailResults,
      recipientCount: totalRecipients,
      // So the screen can say when the PDF was asked for and could not be made
      eventsLeftOut: schedule.eventsLeftOut,
      pdfRequested: Boolean(includePdf),
      pdfAttached: Boolean(pdfAttachment)
    });

  } catch (error) {
    console.error('Error sending trainer schedule:', error?.name || 'error');
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
}
