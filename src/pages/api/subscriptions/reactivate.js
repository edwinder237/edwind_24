/**
 * ============================================
 * POST /api/subscriptions/reactivate
 * ============================================
 *
 * Reactivates a subscription that was scheduled for cancellation.
 * Only works if the subscription hasn't actually ended yet. Safe to repeat.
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
      const { status, body } = await subscriptionCancellation.undo({ organizationId, userId });
      return res.status(status).json(body);
    } catch (err) {
      logFailure('Error reactivating subscription:', err, req);
      return res.status(500).json({ success: false, message: 'Failed to reactivate subscription' });
    }
  }
});
