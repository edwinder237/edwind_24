import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { getStripe } from '../../../lib/stripe/stripeService.js';
import { stripeId } from '../../../lib/stripe/stripeShapes.js';
import { organizationSync } from '../../../lib/stripe/webhookHandlers.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

// Both open the billing tab, which says what is the case and never that it succeeded
const NOT_CHECKED = '/organization-settings?tab=billing&checkout=unchecked';
const NOT_FINISHED = '/organization-settings?tab=billing&checkout=unfinished';

/**
 * GET /api/subscriptions/verify-checkout
 *
 * Where Stripe sends a person after paying. Attaches the paid subscription by
 * the same rules as the webhook, then continues to the projects.
 */
export default createHandler({
  scope: 'public',
  accepts: { GET: { query: { session_id: optional(text('The number of the payment')) } } },
  GET: async (req, res) => {
    const { session_id } = req.query;

    if (!session_id) {
      return res.redirect('/projects');
    }

    try {
      const session = await getStripe().checkout.sessions.retrieve(session_id);

      if (session.status !== 'complete') {
        return res.redirect('/checkout-required');
      }

      const organizationId = session.metadata?.organizationId;
      const subscriptionId = stripeId(session.subscription);

      if (!organizationId || !subscriptionId) {
        console.error('[VERIFY] Missing organizationId or subscription in session');
        return res.redirect(NOT_CHECKED);
      }

      const result = await organizationSync.attachFromCheckout({
        organizationId,
        subscriptionId,
        caller: { type: 'checkout.session.completed', changedBy: 'checkout_return', changedByRole: 'system' }
      });

      if (!result.attached) {
        console.error('[VERIFY] Paid subscription not attached:', result.reason || 'unknown');
        return res.redirect(NOT_FINISHED);
      }

      return res.redirect(`/projects?welcome=${result.planId}&checkout=success`);
    } catch (error) {
      logFailure('[VERIFY] Error verifying checkout:', error, req);
      return res.redirect(NOT_CHECKED);
    }
  }
});
