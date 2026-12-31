/**
 * GET /api/ai/smartpulse-usage
 *
 * Returns today's SmartPulse usage of the organization the user works in.
 */

import { getOrgSubscription, getResourceUsage } from '../../../lib/features/subscriptionService';
import { RESOURCES, hasResourceCapacity } from '../../../lib/features/featureAccess';
import { createHandler } from '../../../lib/api/createHandler';

export default createHandler({
  scope: 'org',
  GET: async (req, res) => {
    const { organizationId } = req.orgContext;
    const [subscription, usage] = await Promise.all([
      getOrgSubscription(organizationId),
      getResourceUsage(organizationId)
    ]);

    if (!subscription) {
      return res.status(200).json({ smartPulse: null });
    }

    const capacity = hasResourceCapacity({
      subscription,
      resource: RESOURCES.SMART_PULSE_PER_DAY,
      currentUsage: usage[RESOURCES.SMART_PULSE_PER_DAY] || 0
    });

    return res.status(200).json({
      smartPulse: {
        used: capacity.current,
        limit: capacity.limit,
        remaining: capacity.available
      }
    });
  }
});
