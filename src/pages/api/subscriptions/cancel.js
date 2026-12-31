/**
 * ============================================
 * POST /api/subscriptions/cancel
 * ============================================
 *
 * Cancels the organization's subscription at the end of the current billing period.
 * The subscription remains active until the period ends. Safe to repeat.
 *
 * PROTECTED: Admin-only access via withAdminScope middleware
 */

import { createHandler } from '../../../lib/api/createHandler';
import { subscriptionCancellation } from '../../../lib/stripe/subscriptionCancellationService.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  POST: async (req, res) => {
    try {
      const { organizationId, userId } = req.orgContext;
      const { status, body } = await subscriptionCancellation.schedule({ organizationId, userId });
      return res.status(status).json(body);
    } catch (err) {
      logFailure('Error cancelling subscription:', err, req);
      return res.status(500).json({ success: false, message: 'Failed to cancel subscription' });
    }
  }
});
