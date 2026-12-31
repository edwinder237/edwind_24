/**
 * ============================================
 * FEEDBACK API
 * ============================================
 *
 * POST: Submits user feedback via email
 * Uses centralized email service
 */

import {
  isEmailServiceConfigured,
  checkRateLimit,
  sendFeedback
} from '../../../lib/email';
import { oneLine } from '../../../lib/email/safeHtml.js';
import { createHandler } from '../../../lib/api/createHandler';
import prisma from '../../../lib/prisma';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'public',
  POST: async (req, res) => {
    // Check email service configuration
    if (!isEmailServiceConfigured()) {
      console.error('RESEND_API_KEY not configured');
      return res.status(500).json({ error: 'Email service not configured' });
    }

    // Check authentication
    const userId = req.cookies.workos_user_id;
    if (!userId || userId === 'undefined') {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    // Rate limiting
    if (checkRateLimit(req, res)) {
      return; // Response already sent by checkRateLimit
    }

    const { type, message, organizationName } = req.body ?? {};

    // Validate required fields
    if (!type || !message || typeof type !== 'string' || typeof message !== 'string') {
      return res.status(400).json({ error: 'Type and message are required' });
    }

    if (type.length > 50) {
      return res.status(400).json({ error: 'Type must be at most 50 characters' });
    }

    if (message.trim().length < 10) {
      return res.status(400).json({ error: 'Message must be at least 10 characters' });
    }

    if (message.length > 2000) {
      return res.status(400).json({ error: 'Message must be less than 2000 characters' });
    }

    // Who writes comes from their own record
    const sender = await prisma.user.findUnique({
      where: { workos_user_id: userId },
      select: { firstName: true, lastName: true, email: true }
    });

    // Send feedback email using centralized service
    const result = await sendFeedback({
      type,
      message: message.trim(),
      userName: oneLine([sender?.firstName, sender?.lastName].filter(Boolean).join(' '), 100) || 'Unknown User',
      userEmail: sender?.email || 'unknown@unknown.com',
      organizationName: oneLine(organizationName, 150) || 'N/A'
    });

    if (result.error) {
      logFailure('Failed to send feedback email:', result.error, req);
      return res.status(500).json({ error: 'Failed to send feedback' });
    }

    return res.status(200).json({ success: true, message: 'Feedback submitted successfully' });
  }
});
