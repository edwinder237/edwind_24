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
import { organizationSync } from '../../../../../lib/stripe/webhookHandlers.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

export default createHandler({
  scope: 'platform',
  PUT: async (req, res) => {
    const { userId } = req.platformAdmin;
    const { id: orgId } = req.query;
    const { isActive } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive (boolean) is required' });
    }

    // Fetch the org
    const org = await prisma.organizations.findUnique({
      where: { id: orgId },
      select: { title: true, info: true, status: true }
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
      // A second call keeps the first one's date and author
      const info = org.status === 'inactive' && org.info?.deactivatedAt
        ? org.info
        : { ...(org.info || {}), deactivatedAt: new Date().toISOString(), deactivatedBy: userId, deactivatedUserCount: 0, deactivationFinishedAt: null };

      // 1. Close the organization. From here on no subscription is attached to it
      await prisma.organizations.update({ where: { id: orgId }, data: { status: 'inactive', info } });
      invalidateSubscriptionCache(orgId);

      // 2. Close the payment pages that are still open, while the rest goes on. A failure doesn't
      //    stop the deactivation: what is paid from now on is not attached, and it is reported
      const paymentPages = organizationSync.closePaymentPages(orgId)
        .then(({ failed }) => failed > 0 && console.error('Some payment pages of a deactivated organization were not closed:', failed))
        .catch(error => logFailure('Closing the payment pages of a deactivated organization failed:', error, req));

      // 3. End its subscription at Stripe
      let subscriptionCanceled = false;
      let warning;
      try {
        subscriptionCanceled = (await organizationSync.endForDeactivation(orgId, { changedBy: userId, changedByRole: 'owner' })).canceled;
      } catch (error) {
        logFailure('⚠️ Ending the subscription of a deactivated organization failed:', error, req);
        warning = 'Its subscription could not be ended at Stripe and may still be charged. Cancel it in the Stripe dashboard.';
      }

      // 4. Switch off all its people
      const { count: affectedUsers } = await prisma.user.updateMany({
        where: { isActive: true, organization_memberships: { some: { organizationId: orgId } } },
        data: { isActive: false }
      });
      await paymentPages;

      // 5. Note that nothing is left to do. Until then the owner console offers to finish it
      await prisma.organizations.update({
        where: { id: orgId },
        data: {
          info: {
            ...info,
            deactivatedUserCount: (info.deactivatedUserCount ?? 0) + affectedUsers,
            ...(!warning && { deactivationFinishedAt: info.deactivationFinishedAt ?? new Date().toISOString() })
          }
        }
      });

      return res.status(200).json({
        success: true,
        message: `Organization "${org.title}" deactivated`,
        affectedUsers,
        subscriptionCanceled,
        ...(warning && { warning })
      });
    }

    // ── REACTIVATE ──
    await prisma.organizations.update({
      where: { id: orgId },
      data: {
        status: 'active',
        info: {
          ...(org.info || {}),
          reactivatedAt: new Date().toISOString(),
          reactivatedBy: userId
        }
      }
    });

    invalidateSubscriptionCache(orgId);

    return res.status(200).json({
      success: true,
      message: `Organization "${org.title}" reactivated. Users remain deactivated and must be reactivated individually.`,
      warning: 'Users have NOT been automatically reactivated. Subscription must be re-established manually.'
    });

  }
});
