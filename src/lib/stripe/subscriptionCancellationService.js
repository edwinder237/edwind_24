/**
 * Connects subscriptionCancellation.js to the database and to Stripe.
 */

import prisma from '../prisma.js';
import { getStripe } from './stripeService.js';
import { invalidateSubscriptionCache } from '../features/subscriptionService.js';
import { createSubscriptionCancellation } from './subscriptionCancellation.js';
import { WEBHOOK_STRIPE_API_VERSION } from './stripeShapes.js';

// Same API version as the webhook code, so both read the same shape
const REQUEST_OPTIONS = { apiVersion: WEBHOOK_STRIPE_API_VERSION, timeout: 5000, maxNetworkRetries: 1 };

export const subscriptionCancellation = createSubscriptionCancellation({
  db: prisma,
  stripeSubscriptions: {
    retrieve: id => getStripe().subscriptions.retrieve(id, {}, REQUEST_OPTIONS),
    update: (id, params) => getStripe().subscriptions.update(id, params, REQUEST_OPTIONS)
  },
  onOrganizationChanged: invalidateSubscriptionCache
});
