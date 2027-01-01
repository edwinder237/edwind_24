/**
 * ============================================
 * POST /api/subscriptions/change-plan
 * ============================================
 *
 * Changes the plan for an existing Stripe subscription.
 * Handles prorations automatically.
 *
 * Request Body:
 * {
 *   planId: 'essential' | 'professional' | 'enterprise',
 *   interval: 'monthly' | 'annual' (optional, defaults to current interval)
 * }
 *
 * PROTECTED: Admin-only access via withAdminScope middleware
 */

import { createHandler } from '../../../lib/api/createHandler';
import { STAYS, oneOf, optional } from '../../../lib/api/accepts.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { getStripe, getPriceIdForPlan } from '../../../lib/stripe/stripeService.js';
import { NOT_THIS_ORGANIZATIONS, namesSomebodyElse } from '../../../lib/stripe/stripeEnvironment.js';
import { organizationSync } from '../../../lib/stripe/webhookHandlers.js';
import prisma from '../../../lib/prisma.js';
import { invalidateSubscriptionCache } from '../../../lib/features/subscriptionService.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  accepts: {
    POST: {
      body: {
        planId: oneOf('The plan', ['essential', 'professional', 'enterprise']),
        interval: optional(oneOf('The billing period', ['monthly', 'annual']), { empty: STAYS })
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;
  const { planId, interval } = req.body;
  const stripe = getStripe();

  // Get current subscription from database
  const currentSubscription = await prisma.subscriptions.findUnique({
    where: { organizationId: orgContext.organizationId },
    include: {
      plan: true
    }
  });

  if (!currentSubscription?.stripeSubscriptionId) {
    return res.status(400).json({
      success: false,
      message: 'No active Stripe subscription found. Please subscribe first.',
      action: 'use_checkout'
    });
  }

  // Get the target plan from database
  const targetPlan = await prisma.subscription_plans.findFirst({
    where: { planId }
  });

  if (!targetPlan) {
    return res.status(404).json({
      success: false,
      message: `Plan '${planId}' not found`
    });
  }

  if (!targetPlan.isActive || !targetPlan.isPublic) {
    return res.status(400).json({
      success: false,
      message: 'This plan is not currently available'
    });
  }

  // Determine the billing interval - use provided or keep current
  let billingInterval = interval;
  if (!billingInterval) {
    // Try to detect current interval from Stripe
    try {
      const stripeSubscription = await stripe.subscriptions.retrieve(currentSubscription.stripeSubscriptionId);
      const currentInterval = stripeSubscription.items.data[0]?.price?.recurring?.interval;
      billingInterval = currentInterval === 'year' ? 'annual' : 'monthly';
    } catch {
      billingInterval = 'monthly'; // Default to monthly if can't detect
    }
  }

  // Get the new Stripe Price ID
  const newPriceId = await getPriceIdForPlan(planId, billingInterval);

  if (!newPriceId) {
    throw new ValidationError(`No Stripe price configured for plan: ${planId} (${billingInterval}). Please contact support.`);
  }

  try {
    // Get the current Stripe subscription to find the item ID
    const stripeSubscription = await stripe.subscriptions.retrieve(currentSubscription.stripeSubscriptionId);

    if (namesSomebodyElse(stripeSubscription?.metadata, orgContext.organizationId)) {
      return res.status(409).json({ success: false, message: NOT_THIS_ORGANIZATIONS });
    }

    if (!stripeSubscription || stripeSubscription.status === 'canceled') {
      return res.status(400).json({
        success: false,
        message: 'Subscription is no longer active in Stripe.',
        action: 'use_checkout'
      });
    }

    // Check if already on this price
    const currentPriceId = stripeSubscription.items.data[0]?.price?.id;
    if (currentPriceId === newPriceId) {
      // Find what plan this price belongs to for better messaging
      const actualPlan = await prisma.subscription_plans.findFirst({
        where: {
          OR: [
            { stripePriceId: currentPriceId },
            { stripeAnnualPriceId: currentPriceId }
          ]
        },
        select: { planId: true, name: true }
      });

      return res.status(400).json({
        success: false,
        message: actualPlan
          ? `You are already on the ${actualPlan.name} plan. Click "Sync" to refresh your subscription data.`
          : 'You are already on this plan and billing interval. Try clicking "Sync" to refresh.',
        currentPlan: actualPlan?.planId || null,
        action: 'sync_recommended'
      });
    }

    // Get the subscription item ID (first item)
    const subscriptionItemId = stripeSubscription.items.data[0]?.id;

    if (!subscriptionItemId) {
      return res.status(400).json({
        success: false,
        message: 'Could not find subscription item to update.'
      });
    }

    // Determine if this is an upgrade or downgrade
    const planOrder = { essential: 1, professional: 2, enterprise: 3 };
    const currentPlanId = currentSubscription.plan?.planId || 'essential';
    const isUpgrade = planOrder[planId] > (planOrder[currentPlanId] || 0);

    // Update the subscription with the new price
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
        organizationId: orgContext.organizationId,
        subscriptionId: currentSubscription.stripeSubscriptionId,
        changedBy: orgContext.userId,
        changedByRole: 'admin',
        entry: {
          eventType: isUpgrade ? 'upgraded' : 'downgraded',
          fromPlanId: currentSubscription.planId,
          toPlanId: targetPlan.planId,
          reason: `User ${isUpgrade ? 'upgraded' : 'downgraded'} to ${targetPlan.name} (${billingInterval})`,
          metadata: { newPriceId, interval: billingInterval }
        }
      });
    } catch (error) {
      // Stripe has already changed the plan: that is the answer. The webhook, or "Sync from Stripe", stores it
      logFailure('Plan changed at Stripe but not stored:', error, req);
    }

    // Invalidate subscription cache so fresh data is returned
    invalidateSubscriptionCache(orgContext.organizationId);

    return res.status(200).json({
      success: true,
      message: `Successfully ${isUpgrade ? 'upgraded' : 'changed'} to ${targetPlan.name}`,
      isUpgrade,
      // Whether it shows here already. If not, the webhook or the next comparison with Stripe stores it
      stored: stored?.stripePriceId === newPriceId,
      subscription: {
        planId,
        planName: targetPlan.name,
        status: stored?.status ?? updatedSubscription.status,
        billingInterval,
        // Stripe has already changed the plan: a missing date must not turn that into an error
        currentPeriodEnd: (stored ?? currentSubscription).currentPeriodEnd?.toISOString() ?? null
      }
    });
    } catch (err) {
      logFailure('Error changing plan:', err, req);

      // Handle specific Stripe errors
      if (err.type === 'StripeCardError') {
        return res.status(400).json({
          success: false,
          message: 'Payment failed. Please update your payment method and try again.',
          action: 'update_payment'
        });
      }

      return res.status(500).json({
        success: false,
        message: 'Failed to change plan. Please try again or contact support.'
      });
    }
  }
});
