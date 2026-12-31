/**
 * ============================================
 * STRIPE SERVICE LAYER
 * ============================================
 *
 * Core service for all Stripe payment operations.
 * Handles customer management, checkout sessions,
 * subscriptions, and billing portal.
 */

import Stripe from 'stripe';
import { AppError } from '../errors/index.js';
import { logFailure } from '../errors/errorLog.js';
import { belongsToOrganization, madeHere, namesOrganization, stripeMetadata } from './stripeEnvironment.js';
import { LIVE_SUBSCRIPTION_STATUSES, STRIPE_READ_LIMITS } from './stripeShapes.js';
import prisma from '../prisma.js';

// Initialize Stripe with API key (uses SDK's default API version)
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

/**
 * Get the Stripe instance
 * @returns {Stripe} Stripe instance
 */
export function getStripe() {
  return stripe;
}

// ============================================
// CUSTOMER MANAGEMENT
// ============================================

/**
 * Create a new Stripe customer for an organization
 *
 * @param {Object} params
 * @param {string} params.organizationId - Organization ID
 * @param {string} params.email - Billing email
 * @param {string} params.name - Organization name
 * @returns {Promise<Stripe.Customer>}
 */
export async function createCustomer({ organizationId, email, name }) {
  try {
    const customer = await stripe.customers.create({
      email,
      name,
      metadata: stripeMetadata(organizationId, { source: 'edwind' })
    });

    // Update subscription with Stripe customer ID
    await prisma.subscriptions.update({
      where: { organizationId },
      data: { stripeCustomerId: customer.id }
    });

    return customer;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to create customer:', error);
    throw error;
  }
}

/**
 * Every Stripe customer made for an organization in this environment. The metadata is only ever
 * written by this server.
 *
 * @param {string} organizationId - Organization ID
 * @param {Object} [options] - Stripe request options
 * @returns {Promise<Stripe.Customer[]>}
 */
export async function findOrganizationCustomers(organizationId, options = STRIPE_READ_LIMITS) {
  const found = await stripe.customers.search(
    { query: `metadata['organizationId']:'${organizationId}'`, limit: 100 },
    options
  );
  return found.data.filter(customer => !customer.deleted && namesOrganization(customer.metadata, organizationId));
}

/**
 * The customer a new checkout can use again: the one with a live subscription,
 * else the newest. Null when there is none, or when Stripe cannot say: then a
 * new one is made, which never blocks a payment.
 */
async function reusableCustomer(organizationId) {
  try {
    const customers = (await findOrganizationCustomers(organizationId)).sort((a, b) => b.created - a.created);
    if (customers.length < 2) return customers[0] ?? null;
    const paying = await Promise.all(
      customers.map(async ({ id }) => {
        const { data } = await stripe.subscriptions.list({ customer: id, limit: 100 }, STRIPE_READ_LIMITS);
        return data.some(({ status }) => LIVE_SUBSCRIPTION_STATUSES.includes(status));
      })
    );
    return customers[Math.max(0, paying.indexOf(true))];
  } catch (error) {
    logFailure('Looking up the Stripe customer failed:', error);
    return null;
  }
}

/**
 * Get or create a Stripe customer for an organization
 * Idempotent - returns existing customer if one exists
 *
 * @param {string} organizationId - Organization ID
 * @returns {Promise<Stripe.Customer>}
 */
export async function getOrCreateCustomer(organizationId) {
  // Check if customer already exists in subscription record
  const subscription = await prisma.subscriptions.findUnique({
    where: { organizationId },
    select: { stripeCustomerId: true, stripeSubscriptionId: true }
  });

  // If we have a Stripe customer ID, retrieve it
  if (subscription?.stripeCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(subscription.stripeCustomerId);
      // A copy of the database can hold another environment's customer: a new checkout does not use it
      if (!customer.deleted && (subscription.stripeSubscriptionId || madeHere(customer.metadata))) {
        return customer;
      }
    } catch (error) {
      // Customer doesn't exist in Stripe, create new one
    }
  }

  // Get organization details
  const organization = await prisma.organizations.findUnique({
    where: { id: organizationId },
    select: { title: true }
  });

  if (!organization) {
    throw new Error(`Organization not found: ${organizationId}`);
  }

  // Get billing email from organization admin
  const adminUser = await prisma.user.findFirst({
    where: {
      organization_memberships: {
        some: {
          organizationId,
          workos_role: { in: ['owner', 'admin', 'Admin', 'Owner'] }
        }
      }
    },
    select: { email: true }
  });

  // Use the one made at an earlier attempt, or create one (without updating subscription - that happens later)
  const customer = (await reusableCustomer(organizationId)) ?? await stripe.customers.create({
    email: adminUser?.email || `billing@${organization.title.toLowerCase().replace(/\s+/g, '')}.com`,
    name: organization.title,
    metadata: stripeMetadata(organizationId, { source: 'edwind' })
  });

  // Store it when there is a row, and only over what was read: a second click may have stored its own
  if (subscription) {
    const { count } = await prisma.subscriptions.updateMany({
      where: { organizationId, stripeCustomerId: subscription.stripeCustomerId, stripeSubscriptionId: subscription.stripeSubscriptionId },
      data: { stripeCustomerId: customer.id }
    });
    if (count === 0) return getOrCreateCustomer(organizationId);
  }

  return customer;
}

// ============================================
// CHECKOUT SESSIONS
// ============================================

/** What Stripe has for one customer; nothing when it does not know the customer. */
async function subscriptionsOfCustomer(customer) {
  try {
    return (await stripe.subscriptions.list({ customer, limit: 100 }, STRIPE_READ_LIMITS)).data;
  } catch (error) {
    if (error?.code === 'resource_missing') return [];
    throw error;
  }
}

/** The answer when Stripe can't be asked before a checkout. */
export const checkoutUnavailable = () => new AppError(
  'The payment cannot be started right now, and nothing was charged. Please try again in a few minutes.',
  503,
  'CHECKOUT_UNAVAILABLE'
);

/** No payment page for an organization that the platform owner closed: it would stay closed after paying. */
export async function assertNotDeactivated(organizationId) {
  const organization = await prisma.organizations.findUnique({ where: { id: organizationId }, select: { status: true } });
  if (organization?.status !== 'inactive') return;
  throw new AppError(
    'This organization is deactivated, so no payment was started and nothing was charged. Please contact support.',
    403,
    'ORGANIZATION_DEACTIVATED'
  );
}

/**
 * Stops a checkout for an organization that already has a live subscription at
 * Stripe, whatever is stored here. When Stripe cannot answer, there is no
 * checkout either: a later payment is better than a second one.
 *
 * @throws {AppError} 409 SUBSCRIPTION_LIVE or 503 CHECKOUT_UNAVAILABLE
 */
async function assertNoLiveSubscription(organizationId) {
  const row = await prisma.subscriptions.findUnique({
    where: { organizationId },
    select: { stripeCustomerId: true }
  });
  const stored = row?.stripeCustomerId;

  let live;
  try {
    const found = (await findOrganizationCustomers(organizationId)).map(({ id }) => id);
    const customers = [...new Set([stored, ...found].filter(Boolean))];
    const lists = await Promise.all(customers.map(subscriptionsOfCustomer));
    live = lists.flat().some(
      subscription =>
        LIVE_SUBSCRIPTION_STATUSES.includes(subscription.status) && belongsToOrganization(subscription, organizationId, stored)
    );
  } catch (error) {
    logFailure('Checking for a live subscription failed:', error);
    throw checkoutUnavailable();
  }

  if (live) {
    throw new AppError(
      'Your organization already has a subscription at Stripe, so no new payment was started. Open "Subscription & Billing" in the organization settings and press "Sync from Stripe".',
      409,
      'SUBSCRIPTION_LIVE'
    );
  }
}

/**
 * Create a Stripe Checkout session for subscription
 *
 * @param {Object} params
 * @param {string} params.organizationId - Organization ID
 * @param {string} params.priceId - Stripe Price ID
 * @param {string} params.successUrl - URL to redirect on success
 * @param {string} params.cancelUrl - URL to redirect on cancel
 * @param {string} params.interval - 'monthly' or 'annual'
 * @param {number} params.trialDays - Trial period in days (0 = no trial)
 * @returns {Promise<Stripe.Checkout.Session>}
 */
export async function createCheckoutSession({
  organizationId,
  priceId,
  successUrl,
  cancelUrl,
  interval = 'monthly',
  trialDays = 0
}) {
  try {
    await assertNotDeactivated(organizationId);
    await assertNoLiveSubscription(organizationId);

    // Get or create customer
    const customer = await getOrCreateCustomer(organizationId);

    // Get the subscription to check current state
    const subscription = await prisma.subscriptions.findUnique({
      where: { organizationId },
      select: { stripeSubscriptionId: true }
    });

    // If already subscribed, use billing portal for changes
    if (subscription?.stripeSubscriptionId) {
      throw new Error('Organization already has an active subscription. Use billing portal to make changes.');
    }

    // Build checkout session config
    const sessionConfig = {
      customer: customer.id,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity: 1
        }
      ],
      success_url: successUrl,
      cancel_url: cancelUrl,
      subscription_data: {
        metadata: stripeMetadata(organizationId, { interval })
      },
      metadata: stripeMetadata(organizationId, { interval }),
      allow_promotion_codes: true,
      billing_address_collection: 'required'
    };

    // Add trial period if specified
    if (trialDays > 0) {
      sessionConfig.subscription_data.trial_period_days = trialDays;
    }

    // Create checkout session
    const session = await stripe.checkout.sessions.create(sessionConfig);

    return session;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to create checkout session:', error);
    throw error;
  }
}

// ============================================
// BILLING PORTAL
// ============================================

/**
 * Create a Stripe Customer Portal session
 *
 * @param {Object} params
 * @param {string} params.organizationId - Organization ID
 * @param {string} params.returnUrl - URL to return to after portal
 * @param {string} [params.customerId] - Optional Stripe customer ID (if already known)
 * @returns {Promise<Stripe.BillingPortal.Session>}
 */
export async function createBillingPortalSession({ organizationId, returnUrl, customerId }) {
  try {
    let stripeCustomerId = customerId;

    // Get customer from database if not provided
    if (!stripeCustomerId) {
      const subscription = await prisma.subscriptions.findUnique({
        where: { organizationId },
        select: { stripeCustomerId: true }
      });
      stripeCustomerId = subscription?.stripeCustomerId;
    }

    if (!stripeCustomerId) {
      throw new Error('No Stripe customer found for this organization');
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: returnUrl
    });

    return session;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to create billing portal session:', error);
    throw error;
  }
}

// ============================================
// SUBSCRIPTION MANAGEMENT
// ============================================

/**
 * Update a subscription's plan (upgrade/downgrade)
 *
 * @param {Object} params
 * @param {string} params.stripeSubscriptionId - Stripe Subscription ID
 * @param {string} params.newPriceId - New Stripe Price ID
 * @param {boolean} params.prorate - Whether to prorate (default: true)
 * @returns {Promise<Stripe.Subscription>}
 */
export async function updateSubscription({ stripeSubscriptionId, newPriceId, prorate = true }) {
  try {
    // Get current subscription to find the item ID
    const subscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);

    if (!subscription || subscription.status === 'canceled') {
      throw new Error('Subscription not found or already canceled');
    }

    // Update the subscription
    const updatedSubscription = await stripe.subscriptions.update(stripeSubscriptionId, {
      items: [
        {
          id: subscription.items.data[0].id,
          price: newPriceId
        }
      ],
      proration_behavior: prorate ? 'create_prorations' : 'none'
    });

    return updatedSubscription;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to update subscription:', error);
    throw error;
  }
}

/**
 * Cancel a subscription
 *
 * @param {Object} params
 * @param {string} params.stripeSubscriptionId - Stripe Subscription ID
 * @param {boolean} params.immediately - Cancel immediately or at period end
 * @returns {Promise<Stripe.Subscription>}
 */
export async function cancelSubscription({ stripeSubscriptionId, immediately = false }) {
  try {
    let canceledSubscription;

    if (immediately) {
      // Cancel immediately
      canceledSubscription = await stripe.subscriptions.cancel(stripeSubscriptionId);
    } else {
      // Cancel at period end
      canceledSubscription = await stripe.subscriptions.update(stripeSubscriptionId, {
        cancel_at_period_end: true
      });
    }

    return canceledSubscription;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to cancel subscription:', error);
    throw error;
  }
}

/**
 * Reactivate a subscription scheduled for cancellation
 *
 * @param {string} stripeSubscriptionId - Stripe Subscription ID
 * @returns {Promise<Stripe.Subscription>}
 */
export async function reactivateSubscription(stripeSubscriptionId) {
  try {
    const subscription = await stripe.subscriptions.update(stripeSubscriptionId, {
      cancel_at_period_end: false
    });

    return subscription;
  } catch (error) {
    logFailure('💳 [STRIPE_ERROR] Failed to reactivate subscription:', error);
    throw error;
  }
}

// ============================================
// WEBHOOK HANDLING
// ============================================

/**
 * Construct and verify a webhook event
 *
 * @param {string|Buffer} rawBody - Raw request body
 * @param {string} signature - Stripe signature header
 * @returns {Stripe.Event}
 */
export function constructWebhookEvent(rawBody, signature) {
  try {
    const event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );
    return event;
  } catch (error) {
    console.error('💳 [STRIPE_ERROR] Webhook signature verification failed');
    throw error;
  }
}

// ============================================
// PRICE & PRODUCT UTILITIES
// ============================================

/**
 * Get the Stripe Price ID for a plan
 *
 * @param {string} planId - Plan ID (essential, professional, enterprise)
 * @param {string} interval - Billing interval (monthly, annual)
 * @returns {Promise<string|null>}
 */
export async function getPriceIdForPlan(planId, interval = 'monthly') {
  const plan = await prisma.subscription_plans.findUnique({
    where: { planId },
    select: {
      stripePriceId: true,
      stripeAnnualPriceId: true
    }
  });

  if (!plan) {
    return null;
  }

  return interval === 'annual' ? plan.stripeAnnualPriceId : plan.stripePriceId;
}

/**
 * Get plan details from a Stripe Price ID
 *
 * @param {string} priceId - Stripe Price ID
 * @returns {Promise<Object|null>}
 */
export async function getPlanFromPriceId(priceId) {
  const plan = await prisma.subscription_plans.findFirst({
    where: {
      OR: [
        { stripePriceId: priceId },
        { stripeAnnualPriceId: priceId }
      ]
    }
  });

  if (!plan) {
    return null;
  }

  const isAnnual = plan.stripeAnnualPriceId === priceId;

  return {
    ...plan,
    billingInterval: isAnnual ? 'annual' : 'monthly'
  };
}

/**
 * Retrieve a Stripe subscription
 *
 * @param {string} stripeSubscriptionId - Stripe Subscription ID
 * @returns {Promise<Stripe.Subscription>}
 */
export async function getStripeSubscription(stripeSubscriptionId) {
  return await stripe.subscriptions.retrieve(stripeSubscriptionId);
}

/**
 * Retrieve a Stripe customer
 *
 * @param {string} stripeCustomerId - Stripe Customer ID
 * @returns {Promise<Stripe.Customer>}
 */
export async function getStripeCustomer(stripeCustomerId) {
  return await stripe.customers.retrieve(stripeCustomerId);
}

// ============================================
// EXPORTS
// ============================================

export default {
  getStripe,
  createCustomer,
  getOrCreateCustomer,
  createCheckoutSession,
  createBillingPortalSession,
  updateSubscription,
  cancelSubscription,
  reactivateSubscription,
  constructWebhookEvent,
  getPriceIdForPlan,
  getPlanFromPriceId,
  getStripeSubscription,
  getStripeCustomer
};
