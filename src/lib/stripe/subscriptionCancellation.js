/**
 * Scheduling the end of an organization's subscription, and taking that back.
 *
 * Both follow the same steps: read the subscription from Stripe as it is now,
 * change it there only when needed, then store what Stripe answered. What is
 * stored is what the webhook would store for the same subscription, so the two
 * can arrive in any order. A request can be repeated safely at any point: when
 * Stripe already holds the wanted state, only the missing part is done.
 *
 * The database and Stripe are passed in, which lets the tests run without a
 * network.
 */

import { ENDED_SUBSCRIPTION_STATUSES, scheduledCancellation } from './stripeShapes.js';

const SCHEDULED = 'cancellation_scheduled';
const REACTIVATED = 'reactivated';

/** Stripe errors after which the change may or may not have been made. */
const UNCERTAIN_ERRORS = ['StripeConnectionError', 'StripeAPIError'];

const TRY_AGAIN = 'You can safely try again in a moment.';

function answer(status, body) {
  return { status, body: { success: status < 400, ...body } };
}

function dateText(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * @param {Object} deps
 * @param {Object} deps.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} deps.stripeSubscriptions - { retrieve(id), update(id, params) }
 * @param {(organizationId: string) => void} [deps.onOrganizationChanged] - Called once Stripe has been asked
 */
export function createSubscriptionCancellation({ db, stripeSubscriptions, onOrganizationChanged }) {
  /** The organization's own row and its subscription at Stripe, or the answer to give instead. */
  async function load(organizationId) {
    const row = await db.subscriptions.findUnique({ where: { organizationId } });
    if (!row) return { refusal: answer(404, { message: 'No subscription found' }) };
    if (!row.stripeSubscriptionId) {
      return { refusal: answer(400, { message: 'No Stripe subscription associated with this account' }) };
    }

    let subscription;
    try {
      subscription = await stripeSubscriptions.retrieve(row.stripeSubscriptionId);
    } catch (error) {
      console.error('Subscription could not be read from Stripe:', error?.code || error?.type || 'unknown');
      if (error?.code === 'resource_missing') {
        return { refusal: answer(409, { message: 'This subscription no longer exists at Stripe. Nothing was changed.' }) };
      }
      return { refusal: answer(502, { message: `Stripe could not be reached. Nothing was changed. ${TRY_AGAIN}` }) };
    }

    if (ENDED_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
      return { refusal: answer(409, { message: 'This subscription has already ended. Choose a plan to subscribe again.' }) };
    }
    return { row, subscription };
  }

  /** Asks Stripe for a change. Returns the subscription, or the answer to give when it failed. */
  async function change(row, params) {
    try {
      return { subscription: await stripeSubscriptions.update(row.stripeSubscriptionId, params) };
    } catch (error) {
      console.error('Subscription could not be changed at Stripe:', error?.code || error?.type || 'unknown');
      const message = UNCERTAIN_ERRORS.includes(error?.type)
        ? `Stripe did not confirm the change, so it may or may not have been made. ${TRY_AGAIN}`
        : 'Stripe did not accept the change. Nothing was changed.';
      return { refusal: answer(502, { message }) };
    }
  }

  /**
   * Stores the date and the history entry together. A repeat writes no second
   * entry: one is added when this request made the change at Stripe, or when
   * the latest entry does not say so yet (an earlier save failed).
   */
  async function save(row, cancelAt, { eventType, changedAtStripe, reason, userId }) {
    await db.$transaction(async tx => {
      const written = await tx.subscriptions.updateMany({
        where: { id: row.id, organizationId: row.organizationId, stripeSubscriptionId: row.stripeSubscriptionId },
        data: { cancelAt }
      });
      if (written.count !== 1) throw new Error('row_changed_meanwhile');

      const latest = await tx.subscription_history.findFirst({
        where: { subscriptionId: row.id, eventType: { in: [SCHEDULED, REACTIVATED] } },
        orderBy: { id: 'desc' }
      });
      if (!changedAtStripe && latest?.eventType === eventType) return;

      await tx.subscription_history.create({
        data: {
          subscriptionId: row.id,
          eventType,
          fromPlanId: row.planId,
          toPlanId: row.planId,
          // Scheduling an end, or taking it back, does not change the status
          fromStatus: row.status,
          toStatus: row.status,
          reason,
          changedBy: userId,
          changedByRole: 'admin',
          metadata: { cancelAt: cancelAt ? cancelAt.toISOString() : null }
        }
      });
    });
  }

  async function trySave(...args) {
    try {
      await save(...args);
      return true;
    } catch (error) {
      console.error('Subscription change accepted by Stripe but not saved:', error?.code || error?.name || 'unknown');
      return false;
    }
  }

  /**
   * Ends the subscription with its current billing period.
   *
   * @param {{ organizationId: string, userId: string }} request
   * @returns {Promise<{ status: number, body: Object }>}
   */
  async function schedule({ organizationId, userId }) {
    const loaded = await load(organizationId);
    if (loaded.refusal) {
      onOrganizationChanged?.(organizationId);
      return loaded.refusal;
    }

    const { row } = loaded;
    let { subscription } = loaded;
    const alreadyScheduled = Boolean(scheduledCancellation(subscription));

    if (!alreadyScheduled) {
      const changed = await change(row, { cancel_at_period_end: true });
      onOrganizationChanged?.(organizationId);
      if (changed.refusal) return changed.refusal;
      subscription = changed.subscription;
    }

    const cancelAt = scheduledCancellation(subscription);
    if (!cancelAt) {
      return answer(502, { message: `Stripe did not confirm the cancellation. ${TRY_AGAIN}` });
    }

    const saved = await trySave(row, cancelAt, {
      eventType: SCHEDULED,
      changedAtStripe: !alreadyScheduled,
      reason: 'User requested cancellation',
      userId
    });
    onOrganizationChanged?.(organizationId);

    if (!saved) {
      return answer(500, {
        stripeUpdated: true,
        cancelAt,
        message: `Your subscription will end on ${dateText(cancelAt)}: Stripe has accepted the cancellation, but we could not save it here. ${TRY_AGAIN}`
      });
    }
    return answer(200, { message: 'Subscription will be cancelled at the end of the billing period', cancelAt });
  }

  /**
   * Takes back a scheduled end, as long as the subscription is still running.
   *
   * @param {{ organizationId: string, userId: string }} request
   * @returns {Promise<{ status: number, body: Object }>}
   */
  async function undo({ organizationId, userId }) {
    const loaded = await load(organizationId);
    if (loaded.refusal) {
      onOrganizationChanged?.(organizationId);
      return loaded.refusal;
    }

    const { row } = loaded;
    let { subscription } = loaded;
    const scheduled = Boolean(scheduledCancellation(subscription));

    // Nothing scheduled at Stripe and nothing left to correct here
    if (!scheduled && !row.cancelAt) {
      return answer(400, { message: 'Subscription is not scheduled for cancellation' });
    }

    if (scheduled) {
      // An end set as a date, not as "with the period", is cleared as a date
      const changed = await change(
        row,
        subscription.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: '' }
      );
      onOrganizationChanged?.(organizationId);
      if (changed.refusal) return changed.refusal;
      subscription = changed.subscription;

      if (scheduledCancellation(subscription)) {
        return answer(502, { message: `Stripe did not confirm the reactivation. ${TRY_AGAIN}` });
      }
    }

    const saved = await trySave(row, null, {
      eventType: REACTIVATED,
      changedAtStripe: scheduled,
      reason: 'User reactivated subscription',
      userId
    });
    onOrganizationChanged?.(organizationId);

    if (!saved) {
      return answer(500, {
        stripeUpdated: true,
        message: `Your subscription will continue: Stripe has accepted the reactivation, but we could not save it here. ${TRY_AGAIN}`
      });
    }
    return answer(200, { message: 'Subscription reactivated successfully' });
  }

  return { schedule, undo };
}
