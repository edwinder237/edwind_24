import {
  isEmailServiceConfigured,
  checkRateLimit,
  readContactForm,
  sendContactForm
} from '../../lib/email';
import { createHandler } from '../../lib/api/createHandler';
import { LONG, optional, text } from '../../lib/api/accepts.js';
import { SUPPORT_EMAIL } from '../../lib/constants.js';
import { logFailure } from '../../lib/errors/errorLog.js';
import prisma from '../../lib/prisma';
import { CONTACT_FORM, reserveOpenEmail } from '../../lib/signup/signupLimits.js';
import { finishEmailUsage } from '../../lib/usage/emailUsage.js';

const innerHandler = createHandler({
  scope: 'public',
  // What is missing, or too long for the form, readContactForm says
  accepts: {
    POST: {
      body: {
        name: optional(text('The name')),
        email: optional(text('The email address')),
        company: optional(text('The company')),
        subject: optional(text('The subject')),
        message: optional(text('The message', { max: LONG }))
      }
    }
  },
  POST: async (req, res) => {
    if (!isEmailServiceConfigured()) {
      console.error('[contact] RESEND_API_KEY not configured');
      return res.status(500).json({
        error: 'Email service is not configured. Please try again later.'
      });
    }

    if (checkRateLimit(req, res)) {
      return;
    }

    const { data, errors } = readContactForm(req.body);
    if (errors.length > 0) {
      return res.status(400).json({ error: `${errors.join('. ')}.`, details: errors });
    }

    // Counted first: a message that can't be counted isn't sent either
    const id = await reserveOpenEmail(prisma, CONTACT_FORM).catch((error) => {
      logFailure('[contact] The message could not be counted:', error, req);
      return null;
    });
    if (id === null) {
      return res.status(503).json({ error: `We can't take messages here right now. Please write to ${SUPPORT_EMAIL}.` });
    }

    const result = await sendContactForm(data);

    if (result.error) {
      logFailure('[contact] Failed to send the message to the team:', result.error, req);
      await finishEmailUsage({ db: prisma, id, emailsSent: 0 });
      return res.status(500).json({
        error: 'Failed to send message. Please try again later.'
      });
    }

    return res.status(200).json({
      success: true,
      message: "Message sent successfully. We'll get back to you soon!",
      id: result.data?.id
    });
  }
});

// Wrap with CORS headers for cross-origin contact form
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  return innerHandler(req, res);
}
