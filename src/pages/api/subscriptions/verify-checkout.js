import { createHandler } from '../../../lib/api/createHandler';
import { getStripe, getPlanFromPriceId } from '../../../lib/stripe/stripeService.js';
import { invalidateSubscriptionCache } from '../../../lib/features/subscriptionService.js';
import prisma from '../../../lib/prisma.js';
import { periodToStore, scheduledCancellation } from '../../../lib/stripe/stripeShapes.js';

// The billing tab says that the payment could not be checked yet, never that it succeeded
const NOT_CHECKED = '/organization-settings?tab=billing&checkout=unchecked';

export default createHandler({
  scope: 'public',
  GET: async (req, res) => {
    const { session_id } = req.query;

    if (!session_id) {
      return res.redirect('/projects');
    }

    try {
      const stripe = getStripe();

      const session = await stripe.checkout.sessions.retrieve(session_id, {
        expand: ['subscription']
      });

      if (session.status !== 'complete') {
        return res.redirect('/checkout-required');
      }

      const organizationId = session.metadata?.organizationId;
      const stripeSubscription = session.subscription;
      const stripeCustomerId = session.customer;

      if (!organizationId || !stripeSubscription) {
        console.error('[VERIFY] Missing organizationId or subscription in session');
        return res.redirect(NOT_CHECKED);
      }

      const stripeSubscriptionId = typeof stripeSubscription === 'string'
        ? stripeSubscription
        : stripeSubscription.id;

      const sub = typeof stripeSubscription === 'string'
        ? await stripe.subscriptions.retrieve(stripeSubscription)
        : stripeSubscription;

      const item = sub.items.data[0];
      const priceId = item?.price?.id;
      const plan = await getPlanFromPriceId(priceId);

      // The billing period as Stripe gives it; a missing date is never made up
      const periodDates = periodToStore(sub);
      const data = {
        stripeCustomerId,
        stripeSubscriptionId,
        stripeProductId: item?.price?.product,
        stripePriceId: priceId,
        planId: plan?.planId || 'professional',
        status: sub.status,
        ...periodDates,
        cancelAt: scheduledCancellation(sub),
        trialStart: sub.trial_start ? new Date(sub.trial_start * 1000) : null,
        trialEnd: sub.trial_end ? new Date(sub.trial_end * 1000) : null
      };

      if (periodDates.currentPeriodStart && periodDates.currentPeriodEnd) {
        await prisma.subscriptions.upsert({
          where: { organizationId },
          create: { organizationId, ...data },
          update: data
        });
      } else {
        // An organization's stored dates stay; without a stored subscription there is nothing to keep them in
        const updated = await prisma.subscriptions.updateMany({ where: { organizationId }, data });
        console.error(
          updated.count > 0
            ? '[VERIFY] Stripe gave no complete billing period: the stored dates were kept'
            : '[VERIFY] Stripe gave no complete billing period: the subscription was not saved'
        );
        // Paid, but not set up here: the billing tab syncs by itself, and says so if it cannot finish yet
        if (updated.count === 0) return res.redirect('/organization-settings?tab=billing&checkout=success');
      }

      invalidateSubscriptionCache(organizationId);

      const resolvedPlanId = plan?.planId || 'essential';
      return res.redirect(`/projects?welcome=${resolvedPlanId}&checkout=success`);

    } catch (error) {
      console.error('[VERIFY] Error verifying checkout:', error?.code || error?.type || error?.name || 'unknown');
      return res.redirect(NOT_CHECKED);
    }
  }
});
