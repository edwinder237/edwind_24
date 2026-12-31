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
import { createOrganizationSync } from './organizationSync.js';
import { createWebhookProcessor } from './webhookProcessor.js';
import { WEBHOOK_STRIPE_API_VERSION } from './stripeShapes.js';

// Shorter than the route's run time, so a slow Stripe call ends in a retry, not a cut-off
const STRIPE_REQUEST_TIMEOUT_MS = 5000;

const READ_OPTIONS = { apiVersion: WEBHOOK_STRIPE_API_VERSION, timeout: STRIPE_REQUEST_TIMEOUT_MS, maxNetworkRetries: 0 };

const processor = createWebhookProcessor({
  db: prisma,
  fetchSubscription: subscriptionId =>
    getStripe().subscriptions.retrieve(subscriptionId, {}, READ_OPTIONS),
  getPlanFromPriceId,
  onOrganizationChanged: organizationId => invalidateSubscriptionCache(organizationId)
});

/** The same rules for the callers that are not a webhook. */
export const organizationSync = createOrganizationSync({
  db: prisma,
  processor,
  // Without a status, Stripe lists every subscription that has not been canceled
  listSubscriptions: async customer => (await getStripe().subscriptions.list({ customer, limit: 100 }, READ_OPTIONS)).data,
  findCustomerId: async organizationId => {
    const found = await getStripe().customers.search({ query: `metadata['organizationId']:'${organizationId}'` }, READ_OPTIONS);
    return found.data[0]?.id ?? null;
  }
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
