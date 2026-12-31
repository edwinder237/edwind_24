/**
 * ============================================
 * STRIPE WEBHOOK EVENT HANDLERS
 * ============================================
 *
 * Connects the webhook processor to the database and to Stripe.
 * The logic lives in webhookProcessor.js.
 */

import prisma from '../prisma.js';
import { findOrganizationCustomers, getStripe, getPlanFromPriceId } from './stripeService.js';
import { invalidateSubscriptionCache } from '../features/subscriptionService.js';
import { createOrganizationSync } from './organizationSync.js';
import { createWebhookProcessor } from './webhookProcessor.js';
import { STRIPE_READ_LIMITS, WEBHOOK_STRIPE_API_VERSION } from './stripeShapes.js';

// The limits are shorter than the route's run time, so a slow Stripe call ends in a retry, not a cut-off
const READ_OPTIONS = { apiVersion: WEBHOOK_STRIPE_API_VERSION, ...STRIPE_READ_LIMITS };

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
  findCustomerIds: async organizationId => (await findOrganizationCustomers(organizationId, READ_OPTIONS)).map(({ id }) => id),
  cancelSubscription: stripeSubscriptionId => getStripe().subscriptions.cancel(stripeSubscriptionId, {}, READ_OPTIONS),
  paymentPages: {
    listOpen: async customer => (await getStripe().checkout.sessions.list({ customer, status: 'open', limit: 100 }, READ_OPTIONS)).data,
    close: sessionId => getStripe().checkout.sessions.expire(sessionId, {}, READ_OPTIONS)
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
