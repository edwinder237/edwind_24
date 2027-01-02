/**
 * PUT /api/internal/organizations/[id]/change-plan
 *
 * Changes the subscription plan for an organization (Owner/L0 only).
 * Handles Stripe subscription updates with proration.
 *
 * Request Body:
 * {
 *   planId: 'essential' | 'professional' | 'enterprise',
 *   interval: 'monthly' | 'annual' (optional, defaults to current interval)
 * }
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { STAYS, oneOf, optional, text } from '../../../../../lib/api/accepts.js';
import prisma from '../../../../../lib/prisma';
import { getStripe, getPriceIdForPlan } from '../../../../../lib/stripe/stripeService';
import { NOT_THIS_ORGANIZATIONS, namesSomebodyElse } from '../../../../../lib/stripe/stripeEnvironment.js';
import { organizationSync } from '../../../../../lib/stripe/webhookHandlers.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'platform',
  accepts: {
    PUT: {
      query: { id: text('The organization\'s number') },
      body: {
        planId: oneOf('The plan', ['essential', 'professional', 'enterprise']),
        interval: optional(oneOf('The billing period', ['monthly', 'annual']), { empty: STAYS })
      }
    }
  },
  PUT: async (req, res) => {
    const { userId } = req.platformAdmin;
    const { id: orgId } = req.query;
    const { planId, interval } = req.body;

    // Get current subscription for the target org
    const currentSubscription = await prisma.subscriptions.findUnique({
      where: { organizationId: orgId },
      include: {
        plan: true,
        organization: { select: { title: true } }
      }
    });

    if (!currentSubscription) {
      return res.status(404).json({ error: 'No subscription found for this organization' });
    }

    if (!currentSubscription.stripeSubscriptionId) {
      return res.status(400).json({
        error: 'No active Stripe subscription found. The organization must subscribe first.'
      });
    }

    // Get the target plan from database
    const targetPlan = await prisma.subscription_plans.findFirst({
      where: { planId }
    });

    if (!targetPlan) {
      return res.status(404).json({ error: `Plan '${planId}' not found` });
    }

    if (!targetPlan.isActive) {
      return res.status(400).json({ error: 'This plan is not currently available' });
    }

    const stripe = getStripe();

    // Determine the billing interval
    let billingInterval = interval;
    if (!billingInterval) {
      try {
        const stripeSubscription = await stripe.subscriptions.retrieve(currentSubscription.stripeSubscriptionId);
        const currentInterval = stripeSubscription.items.data[0]?.price?.recurring?.interval;
        billingInterval = currentInterval === 'year' ? 'annual' : 'monthly';
      } catch {
        billingInterval = 'monthly';
      }
    }

    // Get the new Stripe Price ID
    const newPriceId = await getPriceIdForPlan(planId, billingInterval);
    if (!newPriceId) {
      return res.status(400).json({
        error: `No Stripe price configured for plan: ${planId} (${billingInterval})`
      });
    }

    try {
      // Get the current Stripe subscription
      const stripeSubscription = await stripe.subscriptions.retrieve(currentSubscription.stripeSubscriptionId);

      if (namesSomebodyElse(stripeSubscription?.metadata, orgId)) {
        return res.status(409).json({ error: NOT_THIS_ORGANIZATIONS });
      }

      if (!stripeSubscription || stripeSubscription.status === 'canceled') {
        return res.status(400).json({
          error: 'Subscription is no longer active in Stripe.'
        });
      }

      // Check if already on this price
      const currentPriceId = stripeSubscription.items.data[0]?.price?.id;
      if (currentPriceId === newPriceId) {
        return res.status(400).json({
          error: `Organization is already on the ${targetPlan.name} plan with this billing interval.`
        });
      }

      const subscriptionItemId = stripeSubscription.items.data[0]?.id;
      if (!subscriptionItemId) {
        return res.status(400).json({ error: 'Could not find subscription item to update.' });
      }

      // Determine upgrade vs downgrade
      const planOrder = { essential: 1, professional: 2, enterprise: 3 };
      const currentPlanId = currentSubscription.plan?.planId || 'essential';
      const isUpgrade = planOrder[planId] > (planOrder[currentPlanId] || 0);

      // Update the Stripe subscription
      const updatedSubscription = await stripe.subscriptions.update(
        currentSubscription.stripeSubscriptionId,
        {
          items: [{
            id: subscriptionItemId,
            price: newPriceId
          }],
          proration_behavior: 'create_prorations'
        }
      );

      // Store what Stripe has now, by the webhook's rules; the history says who changed it
      let stored = null;
      try {
        stored = await organizationSync.storePlanChange({
          organizationId: orgId,
          subscriptionId: currentSubscription.stripeSubscriptionId,
          changedBy: userId,
          changedByRole: 'owner',
          entry: {
            eventType: isUpgrade ? 'upgraded' : 'downgraded',
            fromPlanId: currentSubscription.planId,
            toPlanId: targetPlan.planId,
            reason: `Platform owner ${isUpgrade ? 'upgraded' : 'downgraded'} to ${targetPlan.name} (${billingInterval})`,
            metadata: { newPriceId, interval: billingInterval }
          }
        });
      } catch (error) {
        // Stripe has already changed the plan: that is the answer. The webhook, or "Sync from Stripe", stores it
        logFailure('Plan changed at Stripe but not stored:', error, req);
      }

      // Invalidate cache
      invalidateSubscriptionCache(orgId);

      const orgTitle = currentSubscription.organization?.title || orgId;

      return res.status(200).json({
        success: true,
        message: `Successfully ${isUpgrade ? 'upgraded' : 'changed'} "${orgTitle}" to ${targetPlan.name}`,
        isUpgrade,
        // Whether it shows here already. If not, the webhook or the next comparison with Stripe stores it
        stored: stored?.stripePriceId === newPriceId,
        subscription: {
          planId,
          planName: targetPlan.name,
          status: stored?.status ?? updatedSubscription.status,
          billingInterval,
          currentPeriodEnd: (stored ?? currentSubscription).currentPeriodEnd?.toISOString() ?? null
        }
      });
    } catch (err) {
      logFailure('Error changing plan (internal):', err, req);

      if (err.type === 'StripeCardError') {
        return res.status(400).json({
          error: 'Payment failed for this organization. Their payment method may need updating.'
        });
      }

      return res.status(500).json({
        error: 'Failed to change plan. Please try again or check Stripe dashboard.'
      });
    }
  }
});
