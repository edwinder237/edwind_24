/**
 * PUT /api/internal/organizations/[id]/status
 *
 * Toggle organization active/inactive status (Owner only).
 * Deactivation: the organization is closed first, then its subscription is ended
 * at Stripe, then its people are switched off. Each step can be repeated, so a
 * second call goes on where a first one stopped.
 * Reactivation restores org status but does NOT auto-reactivate users.
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { isOwnOrganization } from '../../../../../lib/middleware/withPlatformScope';
import prisma from '../../../../../lib/prisma';
import { organizationSyncWithin } from '../../../../../lib/stripe/webhookHandlers.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

// All calls to Stripe together. It leaves time for the rest of the route; what is not done by then is
// left to "Finish the deactivation"
const STRIPE_BUDGET_MS = 8000;

/**
 * Changes an organization as it is at that very moment: the row is held first, then read, then written.
 *
 * @param {Object} where - The organization, and what it must still be
 * @param {(organization: { status: string|null, info: Object }) => Object} change - What to store
 * @returns {Promise<boolean>} False when it is no longer like that; nothing is stored then
 */
const changeOrganization = (where, change) => prisma.$transaction(async (tx) => {
  const { count } = await tx.organizations.updateMany({ where, data: { id: where.id } });
  if (count === 0) return false;
  const { status, info } = await tx.organizations.findUnique({ where: { id: where.id }, select: { status: true, info: true } });
  await tx.organizations.update({ where: { id: where.id }, data: change({ status, info: info || {} }) });
  return true;
});

export default createHandler({
  scope: 'platform',
  PUT: async (req, res) => {
    const { userId } = req.platformAdmin;
    const { id: orgId } = req.query;
    // `finish`: goes on with a deactivation that stopped halfway, and never starts one
    const { isActive, finish } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive (boolean) is required' });
    }

    // Fetch the org
    const org = await prisma.organizations.findUnique({
      where: { id: orgId },
      select: { title: true }
    });

    if (!org) {
      return res.status(404).json({ error: 'Organization not found' });
    }

    // Prevent a platform admin from deactivating an organization they belong to
    if (!isActive && await isOwnOrganization(req, orgId)) {
      return res.status(400).json({ error: 'Cannot deactivate your own organization' });
    }

    // ── DEACTIVATE ──
    if (!isActive) {
      // 1. Close the organization. From here on no subscription is attached to it.
      //    A second call keeps the first one's date and author
      const isClosed = await changeOrganization({ id: orgId, ...(finish === true && { status: 'inactive' }) }, ({ status, info }) => ({
        status: 'inactive',
        ...(!(status === 'inactive' && info.deactivatedAt) && {
          info: { ...info, deactivatedAt: new Date().toISOString(), deactivatedBy: userId, deactivatedUserCount: 0, deactivationFinishedAt: null }
        })
      }));
      if (!isClosed) {
        return res.status(409).json({ error: 'This organization is active again, so there is no deactivation to finish. Nothing was changed.' });
      }
      invalidateSubscriptionCache(orgId);

      // 2. Close the payment pages that are still open, while the rest goes on. A failure doesn't
      //    stop the deactivation: what is paid from now on is not attached, and it is reported
      const stripe = organizationSyncWithin(STRIPE_BUDGET_MS);
      const paymentPages = stripe.closePaymentPages(orgId).then(
        ({ failed }) => {
          if (failed > 0) console.error('Some payment pages of a deactivated organization were not closed:', failed);
          return failed === 0;
        },
        (error) => {
          logFailure('Closing the payment pages of a deactivated organization failed:', error, req);
          return false;
        }
      );

      // 3. End its subscription at Stripe
      let subscriptionCanceled = false;
      const warnings = [];
      try {
        subscriptionCanceled = (await stripe.endForDeactivation(orgId, { changedBy: userId, changedByRole: 'owner' })).canceled;
      } catch (error) {
        logFailure('⚠️ Ending the subscription of a deactivated organization failed:', error, req);
        warnings.push('Its subscription could not be ended at Stripe and may still be charged. Cancel it in the Stripe dashboard.');
      }

      // 4. Switch off all its people
      const { count: affectedUsers } = await prisma.user.updateMany({
        where: { isActive: true, organization_memberships: { some: { organizationId: orgId, organization: { status: 'inactive' } } } },
        data: { isActive: false }
      });
      if (!(await paymentPages)) {
        warnings.push('Some of its open payment pages could not be closed. "Finish the deactivation" on its page tries again.');
      }

      // 5. Note that nothing is left to do. Until then the owner console offers to finish it
      const isStillClosed = await changeOrganization({ id: orgId, status: 'inactive' }, ({ info }) => ({
        info: {
          ...info,
          deactivatedUserCount: (info.deactivatedUserCount ?? 0) + affectedUsers,
          ...(warnings.length === 0 && { deactivationFinishedAt: info.deactivationFinishedAt ?? new Date().toISOString() })
        }
      }));
      if (!isStillClosed) warnings.push('It was reactivated in the meantime. Look at its status, its people and its subscription.');

      return res.status(200).json({
        success: true,
        message: `Organization "${org.title}" deactivated`,
        affectedUsers,
        subscriptionCanceled,
        ...(warnings.length > 0 && { warning: warnings.join(' ') })
      });
    }

    // ── REACTIVATE ──
    await changeOrganization({ id: orgId }, ({ info }) => ({
      status: 'active',
      info: { ...info, reactivatedAt: new Date().toISOString(), reactivatedBy: userId }
    }));

    invalidateSubscriptionCache(orgId);

    return res.status(200).json({
      success: true,
      message: `Organization "${org.title}" reactivated. Users remain deactivated and must be reactivated individually.`,
      warning: 'Users have NOT been automatically reactivated. Subscription must be re-established manually.'
    });

  }
});
