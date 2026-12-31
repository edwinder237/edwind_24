/**
 * ============================================
 * GET /api/subscriptions
 * ============================================
 *
 * Returns the current organization's subscription information
 * including plan details, resource limits, and billing info.
 * Price/currency/billingInterval are fetched from Stripe (source of truth).
 *
 * PROTECTED: Admin-only access via withAdminScope middleware
 */

import { createHandler } from '../../../lib/api/createHandler';
import { getOrgSubscription, getResourceUsage } from '../../../lib/features/subscriptionService';
import { getStripe } from '../../../lib/stripe/stripeService';
import { ENDED_SUBSCRIPTION_STATUSES, rowIsScheduledToEnd, scheduledCancellation, subscriptionPeriod } from '../../../lib/stripe/stripeShapes';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  GET: async (req, res) => {
    // Organization context is validated by withAdminScope middleware
    const { organizationId } = req.orgContext;

  // Get subscription with plan details and resource usage in parallel
  const [subscription, usage] = await Promise.all([
    getOrgSubscription(organizationId),
    getResourceUsage(organizationId)
  ]);

  // If no subscription, return null - frontend will show subscribe UI
  if (!subscription) {
    return res.status(200).json({
      subscription: null,
      usage: null,
      message: 'No subscription found. Please subscribe to a plan.'
    });
  }

  // Fetch billing details from Stripe (source of truth)
  let price = 0;
  let currency = 'USD';
  let billingInterval = 'monthly';

  let latestPaymentDate = null;
  let nextPaymentDate = null;

  // The scheduled end: as stored, or as Stripe has it when it can be read below
  let cancelAt = rowIsScheduledToEnd(subscription) ? subscription.cancelAt : null;

  // The billing period, the same way
  let { currentPeriodStart, currentPeriodEnd } = subscription;

  if (subscription.stripeSubscriptionId) {
    try {
      const stripe = getStripe();
      const stripeSubscription = await stripe.subscriptions.retrieve(subscription.stripeSubscriptionId, {
        expand: ['latest_invoice']
      });
      cancelAt = ENDED_SUBSCRIPTION_STATUSES.includes(stripeSubscription.status)
        ? null
        : scheduledCancellation(stripeSubscription);

      const period = subscriptionPeriod(stripeSubscription);
      currentPeriodStart = period.start ?? currentPeriodStart;
      currentPeriodEnd = period.end ?? currentPeriodEnd;

      // Payment dates: the next one ends the period, the latest is on the latest invoice
      nextPaymentDate = period.end?.toISOString() ?? null;
      if (stripeSubscription.latest_invoice?.status_transitions?.paid_at) {
        latestPaymentDate = new Date(stripeSubscription.latest_invoice.status_transitions.paid_at * 1000).toISOString();
      } else {
        latestPaymentDate = period.start?.toISOString() ?? null;
      }

      const stripePriceId = stripeSubscription.items.data[0]?.price?.id;

      if (stripePriceId) {
        const stripePrice = await stripe.prices.retrieve(stripePriceId);
        price = stripePrice.unit_amount / 100;
        currency = stripePrice.currency.toUpperCase();
        billingInterval = stripePrice.recurring?.interval === 'year' ? 'annual' : 'monthly';
      }

    } catch (err) {
      logFailure('Failed to fetch billing details from Stripe:', err, req);
      // Fall back to database values for payment dates
      if (!latestPaymentDate && currentPeriodStart) {
        latestPaymentDate = new Date(currentPeriodStart).toISOString();
      }
      if (!nextPaymentDate && currentPeriodEnd) {
        nextPaymentDate = new Date(currentPeriodEnd).toISOString();
      }
      // Fall back to plan's Stripe price if subscription fetch fails
      if (subscription.plan?.stripePriceId) {
        try {
          const stripe = getStripe();
          const stripePrice = await stripe.prices.retrieve(subscription.plan.stripePriceId);
          price = stripePrice.unit_amount / 100;
          currency = stripePrice.currency.toUpperCase();
          billingInterval = stripePrice.recurring?.interval === 'year' ? 'annual' : 'monthly';
        } catch (priceErr) {
          logFailure('Failed to fetch plan price from Stripe:', priceErr, req);
        }
      }
    }
  }

  // Merge custom limits with plan limits (custom takes precedence)
  const resourceLimits = {
    ...subscription.plan.resourceLimits,
    ...(subscription.customLimits || {})
  };

    // Return subscription data with usage
    return res.status(200).json({
      subscription: {
        id: subscription.id,
        organizationId: subscription.organizationId,
        planId: subscription.planId,
        status: subscription.status,
        currentPeriodStart,
        currentPeriodEnd,
        cancelAtPeriodEnd: Boolean(cancelAt),
        cancelAt,
        plan: {
          name: subscription.plan.name,
          description: subscription.plan.description,
          price,
          currency,
          billingInterval,
          features: subscription.plan.features,
          resourceLimits: resourceLimits
        },
        customFeatures: subscription.customFeatures,
        customLimits: subscription.customLimits,
        latestPaymentDate,
        nextPaymentDate
      },
      usage: usage
    });
  }
});
