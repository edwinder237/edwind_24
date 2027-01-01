/**
 * PUT /api/internal/organizations/[id]/status
 *
 * Toggle organization active/inactive status (Owner only).
 * Deactivation: the organization is closed first, then its subscription is ended
 * at Stripe, then its people are switched off, except who also belongs to another
 * organization that is on. Each step can be repeated, so a second call goes on
 * where a first one stopped.
 * Reactivation restores org status but does NOT auto-reactivate users.
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { STAYS, oneOf, optional, text } from '../../../../../lib/api/accepts.js';
import { isOwnOrganization } from '../../../../../lib/middleware/withPlatformScope';
import prisma from '../../../../../lib/prisma';
import { changeOrganization } from '../../../../../lib/organization/changeOrganization.js';
import { countPeople, peopleOf } from '../../../../../lib/organization/organizationPeople.js';
import { organizationSyncWithin } from '../../../../../lib/stripe/webhookHandlers.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';

// All calls to Stripe together. It leaves time for the rest of the route; what is not done by then is
// left to "Finish the deactivation"
const STRIPE_BUDGET_MS = 8000;

export default createHandler({
  scope: 'platform',
  accepts: {
    PUT: {
      query: { id: text('The organization\'s number') },
      body: {
        isActive: oneOf('Whether the organization is on', [true, false]), // a word switches no organization off
        finish: optional(oneOf('Whether to finish', [true, false]), { empty: STAYS })
      }
    }
  },
  PUT: async (req, res) => {
    const { userId } = req.platformAdmin;
    const { id: orgId } = req.query;
    // `finish`: goes on with a deactivation that stopped halfway, and never starts one
    const { isActive, finish } = req.body;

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
      const isClosed = await changeOrganization(prisma, { id: orgId, ...(finish === true && { status: 'inactive' }) }, ({ status, info }) => ({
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
      // What is left of it at Stripe, for the organization's page. Undefined when Stripe didn't say
      let subscriptionLeft;
      const warnings = [];
      // What was left on purpose: trying again would not change it
      const notes = [];
      try {
        const { canceled, left } = await stripe.endForDeactivation(orgId, { changedBy: userId, changedByRole: 'owner' });
        subscriptionCanceled = canceled;
        subscriptionLeft = left;
        if (left?.why === 'of_another') notes.push('The subscription stored for it was left running: at Stripe it is marked as another organization\'s or another environment\'s. Leave it alone in the Stripe dashboard.');
        if (left?.why === 'nothing_known') warnings.push('Stripe knows neither its customer nor its subscription, so it may still be charged. Check the Stripe key, then use "Finish the deactivation" on its page.');
      } catch (error) {
        logFailure('⚠️ Ending the subscription of a deactivated organization failed:', error, req);
        warnings.push('Its subscription could not be ended at Stripe and may still be charged. "Finish the deactivation" on its page tries again.');
      }

      // 4. Switch off its people. Read only now that it is closed, see organizationPeople.js
      const people = await peopleOf(prisma, orgId);
      const { elsewhere, platformAdmins } = countPeople(people).whenOff;
      const { count: affectedUsers } = await prisma.user.updateMany({
        where: { id: { in: people.filter(({ whenOff }) => whenOff === null).map(({ person }) => person.id) }, isActive: true, organization_memberships: { some: { organizationId: orgId, organization: { status: 'inactive' } } } },
        data: { isActive: false }
      });
      if (!(await paymentPages)) {
        warnings.push('Some of its open payment pages could not be closed. "Finish the deactivation" on its page tries again.');
      }

      // 5. Note that nothing is left to do. Until then the owner console offers to finish it
      const isStillClosed = await changeOrganization(prisma, { id: orgId, status: 'inactive' }, ({ info }) => ({
        info: {
          ...info,
          ...(subscriptionLeft !== undefined && { subscriptionLeft }),
          deactivatedUserCount: (info.deactivatedUserCount ?? 0) + affectedUsers,
          ...(warnings.length === 0 && { deactivationFinishedAt: info.deactivationFinishedAt ?? new Date().toISOString() })
        }
      }));
      if (!isStillClosed) warnings.push('It was reactivated in the meantime. Look at its status, its people and its subscription.');

      return res.status(200).json({
        success: true,
        message: `Organization "${org.title}" deactivated`,
        affectedUsers,
        stayed: elsewhere + platformAdmins,
        subscriptionCanceled,
        ...(warnings.length + notes.length > 0 && { warning: [...warnings, ...notes].join(' ') })
      });
    }

    // ── REACTIVATE ──
    // A deletion that stopped halfway is over with it
    await changeOrganization(prisma, { id: orgId }, ({ info: { deletionStartedAt, ...info } }) => ({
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
