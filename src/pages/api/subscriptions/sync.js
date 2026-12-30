/**
 * ============================================
 * POST /api/subscriptions/sync
 * ============================================
 *
 * Syncs subscription data from Stripe to the database.
 * Use this after completing Stripe Checkout to update
 * the local database without requiring webhooks.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { getStripe, getPlanFromPriceId } from '../../../lib/stripe/stripeService.js';
import prisma from '../../../lib/prisma.js';
import { periodToStore, scheduledCancellation } from '../../../lib/stripe/stripeShapes.js';
import { invalidateSubscriptionCache } from '../../../lib/features/subscriptionService.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  POST: async (req, res) => {
    const { orgContext } = req;
  const stripe = getStripe();

  // Find existing subscription record to get Stripe customer ID
  const existingSubscription = await prisma.subscriptions.findUnique({
    where: { organizationId: orgContext.organizationId },
    select: { stripeCustomerId: true }
  });

  // Find Stripe customer by organization metadata
  let stripeCustomerId = existingSubscription?.stripeCustomerId;

  if (!stripeCustomerId) {
    // Search for customer by organization ID in metadata
    const customers = await stripe.customers.search({
      query: `metadata['organizationId']:'${orgContext.organizationId}'`
    });

    if (customers.data.length > 0) {
      stripeCustomerId = customers.data[0].id;
    }
  }

  if (!stripeCustomerId) {
    return res.status(200).json({
      success: false,
      message: 'No Stripe customer found for this organization'
    });
  }

  // Get active subscriptions for this customer
  const stripeSubscriptions = await stripe.subscriptions.list({
    customer: stripeCustomerId,
    status: 'active',
    limit: 1
  });

  if (stripeSubscriptions.data.length === 0) {
    // Check for trialing subscriptions
    const trialingSubscriptions = await stripe.subscriptions.list({
      customer: stripeCustomerId,
      status: 'trialing',
      limit: 1
    });

    if (trialingSubscriptions.data.length === 0) {
      // No active or trialing subscription in Stripe — mark local subscription as canceled
      const localSub = await prisma.subscriptions.findUnique({
        where: { organizationId: orgContext.organizationId },
        select: { id: true, status: true, planId: true }
      });

      if (localSub && localSub.status !== 'canceled') {
        await prisma.subscriptions.update({
          where: { id: localSub.id },
          data: {
            status: 'canceled',
            canceledAt: new Date(),
            stripeSubscriptionId: null,
            stripePriceId: null
          }
        });

        await prisma.subscription_history.create({
          data: {
            subscriptionId: localSub.id,
            eventType: 'canceled',
            fromPlanId: localSub.planId,
            fromStatus: localSub.status,
            toStatus: 'canceled',
            reason: 'No active subscription found in Stripe during sync — marked as canceled'
          }
        });

        invalidateSubscriptionCache(orgContext.organizationId);
      }

      return res.status(200).json({
        success: false,
        message: 'No active subscription found in Stripe',
        canceled: true
      });
    }

    stripeSubscriptions.data = trialingSubscriptions.data;
  }

  const stripeSubscription = stripeSubscriptions.data[0];

  const priceId = stripeSubscription.items.data[0]?.price?.id;
  const plan = await getPlanFromPriceId(priceId);

  if (!plan) {
    return res.status(200).json({
      success: false,
      message: `Unknown price ID: ${priceId}`
    });
  }

  // The billing period as Stripe gives it. A date Stripe does not give is never made up:
  // what is stored stays, and the answer says so.
  const periodDates = periodToStore(stripeSubscription);
  const periodComplete = Boolean(periodDates.currentPeriodStart && periodDates.currentPeriodEnd);

  if (!existingSubscription && !periodComplete) {
    return res.status(200).json({
      success: false,
      message: 'Stripe gave no billing period for this subscription, so it was not saved. Please try again later.'
    });
  }

  // Compute trial dates from Stripe
  const trialStart = stripeSubscription.trial_start
    ? new Date(stripeSubscription.trial_start * 1000)
    : null;
  const trialEnd = stripeSubscription.trial_end
    ? new Date(stripeSubscription.trial_end * 1000)
    : null;

  // Upsert subscription in database (billingInterval fetched from Stripe when needed)
  const dbSubscription = await prisma.subscriptions.upsert({
    where: { organizationId: orgContext.organizationId },
    create: {
      organizationId: orgContext.organizationId,
      stripeCustomerId,
      stripeSubscriptionId: stripeSubscription.id,
      stripeProductId: stripeSubscription.items.data[0]?.price?.product,
      stripePriceId: priceId,
      planId: plan.planId,
      status: stripeSubscription.status,
      ...periodDates,
      cancelAt: scheduledCancellation(stripeSubscription),
      trialStart,
      trialEnd
    },
    update: {
      stripeCustomerId,
      stripeSubscriptionId: stripeSubscription.id,
      stripeProductId: stripeSubscription.items.data[0]?.price?.product,
      stripePriceId: priceId,
      planId: plan.planId,
      status: stripeSubscription.status,
      ...periodDates,
      cancelAt: scheduledCancellation(stripeSubscription),
      trialStart,
      trialEnd
    },
    include: {
      plan: true
    }
  });

  // Invalidate subscription cache so fresh data is returned
  invalidateSubscriptionCache(orgContext.organizationId);

    return res.status(200).json({
      success: true,
      ...(!periodComplete && {
        message: 'Stripe gave no complete billing period, so the stored dates were kept.'
      }),
      subscription: {
        planId: dbSubscription.planId,
        status: dbSubscription.status,
        plan: {
          name: dbSubscription.plan.name
        }
      }
    });
  }
});
