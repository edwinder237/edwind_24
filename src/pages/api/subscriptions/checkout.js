/**
 * ============================================
 * POST /api/subscriptions/checkout
 * ============================================
 *
 * Creates a Stripe Checkout session for subscription.
 * Redirects user to Stripe-hosted checkout page.
 *
 * Request Body:
 * {
 *   planId: 'essential' | 'professional' | 'enterprise',
 *   interval: 'monthly' | 'annual'
 * }
 *
 * Response:
 * {
 *   success: true,
 *   url: 'https://checkout.stripe.com/...',
 *   sessionId: 'cs_xxx'
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { oneOf, optional } from '../../../lib/api/accepts.js';
import { appAddress } from '../../../lib/appAddress.js';
import { ValidationError } from '../../../lib/errors/index.js';
import { assertNotDeactivated, checkoutUnavailable, createCheckoutSession, getPriceIdForPlan } from '../../../lib/stripe/stripeService.js';
import { organizationSync } from '../../../lib/stripe/webhookHandlers.js';
import prisma from '../../../lib/prisma.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  accepts: {
    POST: {
      body: {
        planId: oneOf('The plan', ['essential', 'professional', 'enterprise']),
        interval: optional(oneOf('The billing period', ['monthly', 'annual']))
      }
    }
  },
  POST: async (req, res) => {
    const { orgContext } = req;
  const { planId, interval = 'monthly' } = req.body;

  // Left out is monthly. Sent empty isn't a choice, and nobody is taken to a payment on a guess
  if (interval === null) throw new ValidationError('The billing period is missing');

  // Get the Stripe Price ID for this plan
  const priceId = await getPriceIdForPlan(planId, interval);

  if (!priceId) {
    throw new ValidationError(`No Stripe price configured for plan: ${planId} (${interval}). Please contact support.`);
  }

  // Before anything is changed: what a deactivated organization still holds stays visible to the owner
  await assertNotDeactivated(orgContext.organizationId);

  // A stored subscription that ended makes room; one that is still running is changed in the billing portal
  const { organizationId, userId } = orgContext;
  let room;
  try {
    room = await organizationSync.makeRoomForCheckout(organizationId, { type: 'checkout', changedBy: userId, changedByRole: 'admin' });
  } catch (error) {
    logFailure('Checking the stored subscription before a checkout failed:', error, req);
    throw checkoutUnavailable();
  }

  if (!room) {
    const held = await prisma.subscriptions.findUnique({ where: { organizationId }, select: { planId: true } });
    return res.status(400).json({
      error: 'Already subscribed',
      message: 'Your organization already has a subscription. Use the billing portal to make changes.',
      currentPlan: held?.planId,
      action: 'use_billing_portal'
    });
  }

  // Build URLs — success goes through verify endpoint to sync Stripe data before landing
  const baseUrl = appAddress();
  const successUrl = `${baseUrl}/api/subscriptions/verify-checkout?session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${baseUrl}/`;

    // Create checkout session
    const session = await createCheckoutSession({
      organizationId,
      priceId,
      successUrl,
      cancelUrl,
      interval
    });

    return res.status(200).json({
      success: true,
      url: session.url,
      sessionId: session.id
    });
  }
});
