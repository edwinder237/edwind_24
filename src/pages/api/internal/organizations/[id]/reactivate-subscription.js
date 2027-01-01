/**
 * PUT /api/internal/organizations/[id]/reactivate-subscription
 *
 * Sets a canceled/suspended subscription back to 'active' here (Owner only) and
 * records it in the history. Nothing is started at Stripe: without a
 * subscription there, the organization's members are still asked to pay.
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { text } from '../../../../../lib/api/accepts.js';
import prisma from '../../../../../lib/prisma';
import { writeSubscription } from '../../../../../lib/billing/writeSubscription.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';

export default createHandler({
  scope: 'platform',
  accepts: { PUT: { query: { id: text('The organization\'s number') } } },
  PUT: async (req, res) => {
    const { userId } = req.platformAdmin;
    const { id: orgId } = req.query;

    // Get current subscription
    const subscription = await prisma.subscriptions.findUnique({
      where: { organizationId: orgId },
      select: {
        id: true,
        status: true,
        planId: true,
        updatedAt: true,
        organization: { select: { title: true } }
      }
    });

    if (!subscription) {
      return res.status(404).json({ error: 'No subscription found for this organization' });
    }

    if (subscription.status === 'active' || subscription.status === 'trialing') {
      return res.status(400).json({ error: 'Subscription is already active' });
    }

    const written = await writeSubscription(prisma, subscription, { status: 'active', canceledAt: null, cancelAt: null }, {
      eventType: 'reactivated',
      fromStatus: subscription.status,
      toStatus: 'active',
      reason: 'Reactivated by platform owner',
      changedBy: userId,
      changedByRole: 'owner'
    });
    if (!written) {
      return res.status(409).json({ error: 'This subscription changed in the meantime, so nothing was done. Reload the page and look again.' });
    }

    invalidateSubscriptionCache(orgId);

    return res.status(200).json({
      success: true,
      message: `Subscription reactivated for "${subscription.organization?.title}"`
    });

  }
});
