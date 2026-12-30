/**
 * ============================================
 * STRIPE WEBHOOK EVENT HANDLERS
 * ============================================
 *
 * Connects the webhook processor to the database and to Stripe.
 * The logic lives in webhookProcessor.js.
 */

import prisma from '../prisma.js';
import { getStripe, getPlanFromPriceId } from './stripeService.js';
import { invalidateSubscriptionCache } from '../features/subscriptionService.js';
import { createWebhookProcessor } from './webhookProcessor.js';
import { WEBHOOK_STRIPE_API_VERSION } from './stripeShapes.js';

// Shorter than the route's run time, so a slow Stripe call ends in a retry, not a cut-off
const STRIPE_REQUEST_TIMEOUT_MS = 5000;

const processor = createWebhookProcessor({
  db: prisma,
  fetchSubscription: subscriptionId =>
    getStripe().subscriptions.retrieve(
      subscriptionId,
      {},
      { apiVersion: WEBHOOK_STRIPE_API_VERSION, timeout: STRIPE_REQUEST_TIMEOUT_MS, maxNetworkRetries: 0 }
    ),
  getPlanFromPriceId,
  onOrganizationChanged: invalidateSubscriptionCache
});

/**
 * Process one verified Stripe event.
 *
 * @param {Object} event - Stripe Event object
 * @returns {Promise<{ outcome: string, reason?: string, note?: string }>}
 */
export async function handleWebhookEvent(event) {
  return processor.processEvent(event);
}

export default { handleWebhookEvent };
