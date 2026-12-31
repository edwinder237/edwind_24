/**
 * ============================================
 * POST /api/subscriptions/billing-portal
 * ============================================
 *
 * Creates a Stripe Customer Portal session.
 * Allows customers to manage their subscription, payment methods, and invoices.
 *
 * Response:
 * {
 *   success: true,
 *   url: 'https://billing.stripe.com/...'
 * }
 */

import { createHandler } from '../../../lib/api/createHandler';
import { CUSTOMER_UNKNOWN, NOT_THIS_ORGANIZATIONS, namesSomebodyElse } from '../../../lib/stripe/stripeEnvironment.js';
import { createBillingPortalSession, getOrCreateCustomer, getStripe } from '../../../lib/stripe/stripeService.js';
import prisma from '../../../lib/prisma.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  POST: async (req, res) => {
    const { orgContext } = req;

  // Check if organization has a Stripe customer
  let subscription = await prisma.subscriptions.findUnique({
    where: { organizationId: orgContext.organizationId },
    select: { id: true, stripeCustomerId: true }
  });

  let customerId = subscription?.stripeCustomerId;

  // If no Stripe customer exists, create one
  if (!customerId) {
    // Create Stripe customer (function handles finding org details and admin email)
    const customer = await getOrCreateCustomer(orgContext.organizationId);
    customerId = customer.id;
  } else {
    // The page at Stripe can cancel and change everything of this customer
    const customer = await getStripe().customers.retrieve(customerId).catch((error) => {
      if (error?.code === 'resource_missing') return null;
      throw error;
    });
    if (!customer || customer.deleted) {
      return res.status(409).json({ success: false, message: CUSTOMER_UNKNOWN });
    }
    if (namesSomebodyElse(customer.metadata, orgContext.organizationId)) {
      return res.status(409).json({ success: false, message: NOT_THIS_ORGANIZATIONS });
    }
  }

  // Build return URL
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || `http://localhost:${process.env.PORT || 8081}`;
  const returnUrl = `${baseUrl}/organization-settings`;

    // Create billing portal session
    const session = await createBillingPortalSession({
      organizationId: orgContext.organizationId,
      returnUrl,
      customerId
    });

    return res.status(200).json({
      success: true,
      url: session.url
    });
  }
});
