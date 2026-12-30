import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import puppeteer from 'puppeteer';
import {
  isValidEmail,
  cleanEmail,
  sendWithRetry,
  EMAIL_SENDERS
} from '../../../lib/email';
import { enforceResourceLimit } from '../../../lib/features/subscriptionService';
import { RESOURCES } from '../../../lib/features/featureAccess';
import { findOwnProject, findProjectEvents, eventIdsFrom, toRecordId, projectLinks } from '../../../lib/projects/ownProject';
import { startEmailUsage, finishEmailUsage } from '../../../lib/usage/usageLogger';
import { buildTrainerScheduleHtml, SCHEDULE_LANGUAGES } from '../../../lib/projects/trainerScheduleHtml';
import { lockDownPdfPage, PDF_BROWSER_ARGS, PDF_STEP_TIMEOUT_MS } from '../../../lib/projects/pdfPage';
import { ownLogoAddress, fetchImageAsData, embedImage } from '../../../lib/projects/pdfImages';
import { safeTimeZone, escapeHtml, safeHttpUrl } from '../../../lib/email/safeHtml';

// Most addresses one schedule email may go to (To, CC and BCC together)
const MAX_SCHEDULE_RECIPIENTS = 20;

// Longest subject line accepted from the sender
const MAX_SUBJECT_LENGTH = 200;

/**
 * Unified trainer schedule API handler
 * Supports both preview and send actions
 *
 * POST /api/projects/trainer-schedule
 * Body: { action: 'preview' | 'send', ...params }
 */
export default createHandler({
  scope: 'org',

  POST: async (req, res) => {
    const { action = 'preview' } = req.body;

    if (action === 'preview') {
      return handlePreview(req, res);
    } else if (action === 'send') {
      return handleSend(req, res);
    } else {
      return res.status(400).json({ message: 'Invalid action. Use "preview" or "send".' });
    }
  }
});

/**
 * Build the schedule for a project of the signed-in organization.
 * The request names the project and the events; what is shown comes from the database.
 *
 * @returns {Promise<{ status: number, message: string }|{ html: string, project: Object }>}
 */
async function buildSchedule(req, emptyMessage) {
  const { projectId, dailyFocusData, showLogo = true, showFocusOfDay = true, showTimezone = true } = req.body;

  if (!projectId) {
    return { status: 400, message: 'Missing required field: projectId' };
  }

  const eventIds = eventIdsFrom(req.body.events);
  if (!eventIds) {
    return { status: 400, message: emptyMessage };
  }

  // A link alone is not enough: group members and attendees must be enrolled in this
  // project and not removed, and groups must be groups of this project
  const links = projectLinks({ projectId: toRecordId(projectId), orgContext: req.orgContext });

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

  const html = buildTrainerScheduleHtml({
    projectTitle: project.title || 'Training Project',
    projectGroups: project.groups || [],
    organizationLogoUrl: project.sub_organization?.organization?.logo_url || null,
    events,
    dailyFocusData,
    showLogo: showLogo !== false,
    showFocusOfDay: showFocusOfDay !== false,
    showTimezone: showTimezone !== false,
    timezone: safeTimeZone(req.body.timezone, 'America/Edmonton'),
    language: SCHEDULE_LANGUAGES.includes(req.body.language) ? req.body.language : 'en'
  });

  return { html, project };
}

/**
 * Addresses typed by the sender: valid, lower-cased, without repeats.
 *
 * @returns {{ valid: string[], invalid: string[] }}
 */
function addressList(value) {
  const valid = [];
  const invalid = [];
  for (const entry of Array.isArray(value) ? value : []) {
    if (isValidEmail(entry)) {
      const address = cleanEmail(entry);
      if (!valid.includes(address)) valid.push(address);
    } else {
      invalid.push(typeof entry === 'string' ? entry.slice(0, 100) : '(not text)');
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
      html: schedule.html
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
 * Turn the schedule into a PDF. Returns null when no browser is available.
 */
async function renderPdf(emailHtml) {
  // Try to find Chrome in common locations
  const possiblePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', // macOS
    '/usr/bin/google-chrome', // Linux
    '/usr/bin/chromium-browser', // Linux Chromium
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', // Windows
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', // Windows x86
  ];

  let executablePath = null;
  const fs = require('fs');
  for (const path of possiblePaths) {
    if (fs.existsSync(path)) {
      executablePath = path;
      break;
    }
  }

  const launchOptions = {
    headless: true,
    args: [...PDF_BROWSER_ARGS]
  };

  // Use found Chrome path, or let puppeteer try to find it
  if (executablePath) {
    launchOptions.executablePath = executablePath;
  }

  const browser = await puppeteer.launch(launchOptions);
  try {
    const page = await browser.newPage();

    // No scripts, and nothing loaded from outside this page
    await lockDownPdfPage(page);

    // Set viewport to match the email template width
    await page.setViewport({ width: 900, height: 1200 });

    // Create a clean PDF-optimized version of the email HTML
    const pdfHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <style>
          @page {
            size: A4 portrait;
            margin: 0;
          }
          * {
            box-sizing: border-box;
          }
          body {
            margin: 0;
            padding: 15px;
            width: 100%;
            background-color: #ffffff !important;
          }
          /* Remove email background colors for cleaner PDF */
          .nl-container, [style*="background-color: #ebebeb"] {
            background-color: #ffffff !important;
          }
          /* Override fixed widths to be responsive */
          table[width="900"],
          .row-content,
          table[style*="width: 900px"] {
            width: 100% !important;
            max-width: 100% !important;
          }
          /* Ensure images scale properly */
          img {
            max-width: 100%;
            height: auto;
          }
          /* Better table formatting for PDF */
          td, th {
            word-wrap: break-word;
          }
        </style>
      </head>
      <body>
        ${emailHtml}
      </body>
      </html>
    `;

    await page.setContent(pdfHtml, { waitUntil: 'load', timeout: PDF_STEP_TIMEOUT_MS });

    // Use scale option to fit content to A4 width
    const pdfUint8Array = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '10mm', bottom: '10mm', left: '5mm', right: '5mm' },
      scale: 0.7, // Scale down to fit 900px content into A4 width
      preferCSSPageSize: false,
      timeout: PDF_STEP_TIMEOUT_MS
    });

    return Buffer.from(pdfUint8Array);
  } finally {
    await browser.close();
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

    if (!req.body.projectId || to.valid.length + to.invalid.length === 0) {
      return res.status(400).json({ message: 'Missing required fields: projectId and trainerEmails' });
    }

    const invalidEmails = [...to.invalid, ...cc.invalid, ...bcc.invalid];
    if (invalidEmails.length > 0) {
      return res.status(400).json({
        message: `Invalid email addresses: ${invalidEmails.join(', ')}`
      });
    }

    const totalRecipients = to.valid.length + cc.valid.length + bcc.valid.length;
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

    // Check email limit
    const limitCheck = await enforceResourceLimit(req.orgContext.organizationId, RESOURCES.EMAILS_PER_MONTH, totalRecipients);
    if (!limitCheck.allowed) return res.status(limitCheck.status).json(limitCheck.body);

    // The usage row is written before sending, so the limit holds even if this request is cut off.
    // If it cannot be written, nothing is sent.
    let usage;
    try {
      usage = await startEmailUsage({
        action: 'send_trainer_schedule',
        organizationId: req.orgContext.organizationId,
        userId: req.orgContext?.userId,
        projectId: schedule.project.id,
        emails: totalRecipients
      });
    } catch (error) {
      console.error('Email usage could not be recorded:', error?.code || error?.name || 'error');
      return res.status(503).json({ success: false, message: 'Emails cannot be sent right now. Please try again in a moment.' });
    }

    // Generate PDF attachment if requested
    let pdfAttachment = null;
    if (includePdf) {
      try {
        // The PDF page loads nothing itself: the organization's own logo is fetched here and placed in
        // the page as data. A logo that is not ours, or cannot be fetched, is taken out of the PDF page.
        let pdfHtml = emailHtml;
        const pageLogo = safeHttpUrl(schedule.project.sub_organization?.organization?.logo_url);
        if (pageLogo && req.body.showLogo !== false) {
          const ownLogo = ownLogoAddress(pageLogo, req.orgContext.organizationId);
          pdfHtml = embedImage(emailHtml, escapeHtml(pageLogo), ownLogo ? await fetchImageAsData({ url: ownLogo }) : null);
        }

        const pdfBuffer = await renderPdf(pdfHtml);
        pdfAttachment = {
          filename: `${projectTitle.replace(/[^a-zA-Z0-9]/g, '_')}_Schedule.pdf`,
          content: pdfBuffer
        };
      } catch (pdfError) {
        console.error('Error generating PDF:', pdfError?.name || 'error');
        // Continue without attachment if PDF generation fails
      }
    }

    const subject = typeof customSubject === 'string' && customSubject.trim()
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
    await finishEmailUsage({ id: usage.id, emailsSent: successCount > 0 ? totalRecipients : 0 });

    res.status(200).json({
      success: successCount > 0,
      message: successCount > 0
        ? `Schedule sent successfully to ${totalRecipients} recipient(s)`
        : 'Failed to send schedule',
      results: emailResults,
      recipientCount: totalRecipients
    });

  } catch (error) {
    console.error('Error sending trainer schedule:', error?.name || 'error');
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
}
