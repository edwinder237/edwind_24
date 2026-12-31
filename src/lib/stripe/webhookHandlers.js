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

/** The rules, connected to the database and to Stripe. `limits` is asked before every single call to Stripe. */
function connect(limits) {
  const processor = createWebhookProcessor({
    db: prisma,
    fetchSubscription: async subscriptionId => getStripe().subscriptions.retrieve(subscriptionId, {}, limits()),
    getPlanFromPriceId,
    onOrganizationChanged: organizationId => invalidateSubscriptionCache(organizationId)
  });
  const organizationSync = createOrganizationSync({
    db: prisma,
    processor,
    // Without a status, Stripe lists every subscription that has not been canceled
    listSubscriptions: async customer => (await getStripe().subscriptions.list({ customer, limit: 100 }, limits())).data,
    findCustomerIds: async organizationId => (await findOrganizationCustomers(organizationId, limits())).map(({ id }) => id),
    cancelSubscription: async stripeSubscriptionId => getStripe().subscriptions.cancel(stripeSubscriptionId, {}, limits()),
    deleteCustomer: async customer => getStripe().customers.del(customer, {}, limits()),
    paymentPages: {
      listOpen: async customer => (await getStripe().checkout.sessions.list({ customer, status: 'open', limit: 100 }, limits())).data,
      close: async sessionId => getStripe().checkout.sessions.expire(sessionId, {}, limits())
    }
  });
  return { processor, organizationSync };
}

const everyCaller = connect(() => READ_OPTIONS);

/** The same rules for the callers that are not a webhook. */
export const organizationSync = everyCaller.organizationSync;

/**
 * The same again, for several calls that share one time limit: once it is used
 * up, no further call to Stripe is started.
 *
 * @param {number} milliseconds - For all calls to Stripe together
 */
export function organizationSyncWithin(milliseconds) {
  const end = Date.now() + milliseconds;
  return connect(() => {
    const left = end - Date.now();
    if (left <= 0) throw new Error('No time left for another call to Stripe');
    return { ...READ_OPTIONS, timeout: Math.min(READ_OPTIONS.timeout, left) };
  }).organizationSync;
}

/**
 * Process one verified Stripe event.
 *
 * @param {Object} event - Stripe Event object
 * @returns {Promise<{ outcome: string, reason?: string, note?: string }>}
 */
export async function handleWebhookEvent(event) {
  return everyCaller.processor.processEvent(event);
}

export default { handleWebhookEvent };
