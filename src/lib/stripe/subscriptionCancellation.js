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

import { NOT_THIS_ORGANIZATIONS, namesSomebodyElse } from './stripeEnvironment.js';
import { ENDED_SUBSCRIPTION_STATUSES, scheduledCancellation } from './stripeShapes.js';
import { logFailure } from '../errors/errorLog.js';

const SCHEDULED = 'cancellation_scheduled';
const REACTIVATED = 'reactivated';

/** Stripe errors after which the change may or may not have been made. */
const UNCERTAIN_ERRORS = ['StripeConnectionError', 'StripeAPIError'];

/** How often a save starts over when the row keeps changing. */
const MAX_SAVE_ATTEMPTS = 3;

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
      logFailure('Subscription could not be read from Stripe:', error);
      if (error?.code === 'resource_missing') {
        return { refusal: answer(409, { message: 'This subscription no longer exists at Stripe. Nothing was changed.' }) };
      }
      return { refusal: answer(502, { message: `Stripe could not be reached. Nothing was changed. ${TRY_AGAIN}` }) };
    }

    if (namesSomebodyElse(subscription.metadata, organizationId)) {
      return { refusal: answer(409, { message: NOT_THIS_ORGANIZATIONS }) };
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
      logFailure('Subscription could not be changed at Stripe:', error);
      const message = UNCERTAIN_ERRORS.includes(error?.type)
        ? `Stripe did not confirm the change, so it may or may not have been made. ${TRY_AGAIN}`
        : 'Stripe did not accept the change. Nothing was changed.';
      return { refusal: answer(502, { message }) };
    }
  }

  /**
   * Writes the date, and the history entry when one is given, together. Writes
   * nothing and returns false when the row is no longer the one that was read.
   */
  async function writeOnce(row, cancelAt, entry) {
    return db.$transaction(async tx => {
      const written = await tx.subscriptions.updateMany({
        where: {
          id: row.id,
          organizationId: row.organizationId,
          stripeSubscriptionId: row.stripeSubscriptionId,
          updatedAt: row.updatedAt
        },
        data: { cancelAt }
      });
      if (written.count !== 1) return false;
      if (!entry) return true;

      // A repeat writes no second entry: one is added when this request made the change at
      // Stripe, or when the latest entry does not say so yet (an earlier save failed)
      const latest = await tx.subscription_history.findFirst({
        where: { subscriptionId: row.id, eventType: { in: [SCHEDULED, REACTIVATED] } },
        orderBy: { id: 'desc' }
      });
      if (!entry.changedAtStripe && latest?.eventType === entry.eventType) return true;

      await tx.subscription_history.create({
        data: {
          subscriptionId: row.id,
          eventType: entry.eventType,
          fromPlanId: row.planId,
          toPlanId: row.planId,
          // Scheduling an end, or taking it back, does not change the status
          fromStatus: row.status,
          toStatus: row.status,
          reason: entry.reason,
          changedBy: entry.userId,
          changedByRole: 'admin',
          metadata: { cancelAt: cancelAt ? cancelAt.toISOString() : null }
        }
      });
      return true;
    });
  }

  /**
   * Stores what Stripe holds. When the row was changed since it was read (a
   * second request, or the webhook), the row and Stripe are read again and
   * that is stored instead, so an older answer never replaces a newer one.
   *
   * The history entry is written only while Stripe still holds what this
   * request asked for.
   *
   * @returns {Promise<{ saved: boolean, cancelAt?: Date|null }>} cancelAt as stored
   */
  async function save(firstRow, firstCancelAt, entry) {
    let row = firstRow;
    let cancelAt = firstCancelAt;
    try {
      for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
        const asRequested = Boolean(cancelAt) === (entry.eventType === SCHEDULED);
        if (await writeOnce(row, cancelAt, asRequested ? entry : null)) return { saved: true, cancelAt };

        // The row first, then Stripe: a change after this read shows up as a changed row again
        row = await db.subscriptions.findUnique({ where: { organizationId: firstRow.organizationId } });
        if (row?.stripeSubscriptionId !== firstRow.stripeSubscriptionId) break;
        const subscription = await stripeSubscriptions.retrieve(row.stripeSubscriptionId);
        if (ENDED_SUBSCRIPTION_STATUSES.includes(subscription.status)) break;
        cancelAt = scheduledCancellation(subscription);
      }
      console.error('Subscription change accepted by Stripe but not saved: row changed meanwhile');
    } catch (error) {
      logFailure('Subscription change accepted by Stripe but not saved:', error);
    }
    return { saved: false };
  }

  /**
   * Ends the subscription with its current billing period, or leaves an end
   * already set at Stripe as it is; the answer names the date.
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

    const result = await save(row, cancelAt, {
      eventType: SCHEDULED,
      changedAtStripe: !alreadyScheduled,
      reason: 'User requested cancellation',
      userId
    });
    onOrganizationChanged?.(organizationId);

    if (!result.saved) {
      return answer(500, {
        stripeUpdated: true,
        cancelAt,
        message: `Your subscription will end on ${dateText(cancelAt)}: Stripe has accepted the cancellation, but we could not save it here. ${TRY_AGAIN}`
      });
    }
    if (!result.cancelAt) {
      return answer(409, { message: 'The subscription was reactivated at the same moment, so it will continue.' });
    }
    return answer(200, { message: `Subscription will be cancelled on ${dateText(result.cancelAt)}`, cancelAt: result.cancelAt });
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

    const result = await save(row, null, {
      eventType: REACTIVATED,
      changedAtStripe: scheduled,
      reason: 'User reactivated subscription',
      userId
    });
    onOrganizationChanged?.(organizationId);

    if (!result.saved) {
      return answer(500, {
        stripeUpdated: true,
        message: `Your subscription will continue: Stripe has accepted the reactivation, but we could not save it here. ${TRY_AGAIN}`
      });
    }
    if (result.cancelAt) {
      return answer(409, {
        message: `The subscription was cancelled at the same moment, so it will end on ${dateText(result.cancelAt)}.`
      });
    }
    return answer(200, { message: 'Subscription reactivated successfully' });
  }

  return { schedule, undo };
}
