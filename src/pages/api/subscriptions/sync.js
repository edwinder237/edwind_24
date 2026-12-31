/**
 * ============================================
 * POST /api/subscriptions/sync
 * ============================================
 *
 * Brings the organization's subscription in line with Stripe, by the same
 * rules as the webhook. When Stripe has nothing for the organization, nothing
 * is changed, and the answer says so.
 */

import { createHandler } from '../../../lib/api/createHandler';
import { organizationSync } from '../../../lib/stripe/webhookHandlers.js';
import prisma from '../../../lib/prisma.js';
import { logFailure } from '../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'admin',
  skipSubscriptionCheck: true,
  POST: async (req, res) => {
    const { organizationId, userId } = req.orgContext;

    let result;
    try {
      result = await organizationSync.syncOrganization(
        organizationId,
        { type: 'sync', changedBy: userId, changedByRole: 'admin' },
        { everyCustomer: true }
      );
    } catch (error) {
      logFailure('Subscription sync failed:', error, req);
      return res.status(502).json({
        success: false,
        message: 'The subscription could not be synced right now. Please try again in a moment.'
      });
    }

    if (result.outcome === 'ended') {
      return res.status(200).json({ success: false, canceled: true, message: 'This subscription has ended at Stripe.' });
    }
    if (result.outcome === 'nothing_found') {
      console.error('Subscription sync changed nothing:', result.reason);
      return res.status(200).json({
        success: false,
        message:
          result.reason === 'period_missing'
            ? 'Stripe gave no billing period for this subscription, so it was not saved. Please try again later.'
            : 'No subscription for this organization was found at Stripe. Nothing was changed.'
      });
    }

    const stored = await prisma.subscriptions.findUnique({ where: { organizationId }, include: { plan: true } });
    return res.status(200).json({
      success: true,
      ...(result.periodMissing && { message: 'Stripe gave no complete billing period, so the stored dates were kept.' }),
      subscription: { planId: stored.planId, status: stored.status, plan: { name: stored.plan?.name ?? stored.planId } }
    });
  }
});
