/**
 * Stripe webhook event processing.
 *
 * Every handled event leads to the same step: read the subscription from
 * Stripe as it is now and bring the organization's row in line with it. The
 * copy inside the event is never written, so a repeated, retried or late
 * event ends in the same state as a single on-time one. The row is read before
 * Stripe is asked, and written only while it is still that row, so of events
 * that arrive together an older answer never replaces a newer one.
 *
 * "Sync from Stripe", the return from a checkout and the check on page load use
 * the same step (see organizationSync.js), so they follow the same rules.
 *
 * While the platform owner has an organization deactivated, no subscription is
 * attached to it. A payment that arrives all the same is logged as an error and
 * noted in the organization's subscription history.
 *
 * This module has no direct dependency on the database or on Stripe: both are
 * passed in, which is what lets the tests run without a network.
 */

import {
  ENDED_SUBSCRIPTION_STATUSES,
  LIVE_SUBSCRIPTION_STATUSES,
  dateFromUnix,
  invoiceSubscriptionId,
  scheduledCancellation,
  stripeId,
  subscriptionPeriod,
  subscriptionPrice
} from './stripeShapes.js';
import { belongsToOrganization, namesOrganization } from './stripeEnvironment.js';

/** A failure that is expected to pass: the caller should ask Stripe to retry. */
export class RetryableWebhookError extends Error {
  constructor(reason, code) {
    super(reason);
    this.name = 'RetryableWebhookError';
    this.reason = reason;
    this.code = code || null;
  }
}

const ATTEMPTS = 3;

/** Another event, the return from a checkout or a click wrote the row between our read and our write. */
const wasOvertaken = error => error?.reason === 'row_changed_meanwhile' || error?.code === 'P2002';

/** Looks again when overtaken: events, and the return from a checkout, often arrive together. */
export async function retryWhenOvertaken(run) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt === ATTEMPTS || !wasOvertaken(error)) throw error;
    }
  }
}

const HOLDS_ANOTHER = 'row_holds_another_subscription';
/** An organization the platform owner has not deactivated, and that is not deleted */
const openOrganization = id => ({ id, deletedAt: null, OR: [{ status: null }, { status: { not: 'inactive' } }] });
/** The caller's type when the platform owner deactivates an organization */
export const DEACTIVATION = 'organization_deactivated';

const SUBSCRIPTION_EVENTS = [
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.trial_will_end'
];

const INVOICE_EVENTS = ['invoice.paid', 'invoice.payment_failed'];

/** Fields compared to decide whether the row changes. */
const TRACKED_FIELDS = [
  'status',
  'planId',
  'stripeCustomerId',
  'stripeSubscriptionId',
  'stripeProductId',
  'stripePriceId',
  'currentPeriodStart',
  'currentPeriodEnd',
  'cancelAt',
  'canceledAt',
  'trialStart',
  'trialEnd'
];

function sameValue(a, b) {
  if (a instanceof Date || b instanceof Date) {
    const left = a instanceof Date ? a.getTime() : a ?? null;
    const right = b instanceof Date ? b.getTime() : b ?? null;
    return left === right;
  }
  return (a ?? null) === (b ?? null);
}

function ignored(reason) {
  return { outcome: 'ignored', reason };
}

/**
 * The row an organization should hold, given the subscription as Stripe has it now.
 */
function nextRowState(row, subscription, plan, now) {
  // A status set by an admin is never replaced by Stripe's
  const keepStatus = row.status === 'suspended';

  if (ENDED_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
    return {
      status: keepStatus ? row.status : 'canceled',
      canceledAt: row.canceledAt ?? dateFromUnix(subscription.canceled_at) ?? now,
      stripeSubscriptionId: null,
      stripePriceId: null
    };
  }

  const period = subscriptionPeriod(subscription);
  const { priceId, productId } = subscriptionPrice(subscription);

  return {
    status: keepStatus ? row.status : subscription.status,
    planId: plan?.planId ?? row.planId,
    stripeSubscriptionId: subscription.id,
    stripeProductId: productId ?? row.stripeProductId,
    stripePriceId: priceId ?? row.stripePriceId,
    currentPeriodStart: period.start ?? row.currentPeriodStart,
    currentPeriodEnd: period.end ?? row.currentPeriodEnd,
    cancelAt: scheduledCancellation(subscription),
    canceledAt: row.status === 'canceled' ? null : row.canceledAt ?? null,
    trialStart: dateFromUnix(subscription.trial_start),
    trialEnd: dateFromUnix(subscription.trial_end)
  };
}

/**
 * History entry for a change, or null when the change needs none
 * (for example a renewal that only moves the billing period).
 */
function historyFor(row, next, eventType) {
  const statusChanged = 'status' in next && !sameValue(row.status, next.status);
  const planChanged = 'planId' in next && !sameValue(row.planId, next.planId);
  const attached = !row.stripeSubscriptionId && Boolean(next.stripeSubscriptionId);
  const detached = Boolean(row.stripeSubscriptionId) && next.stripeSubscriptionId === null;

  if (!statusChanged && !planChanged && !attached && !detached) return null;

  const toStatus = next.status ?? row.status;
  let type = 'synced';
  let reason = 'Subscription updated from Stripe';

  // Only once Stripe said it ended: while it still runs, what changed is written down as what it is
  if (eventType === DEACTIVATION && detached) {
    type = 'canceled';
    reason = 'Organization deactivated by platform owner';
  } else if (toStatus === 'canceled' && statusChanged) {
    type = 'canceled';
    reason = 'Subscription canceled';
  } else if (attached && eventType === 'checkout.session.completed') {
    type = 'checkout_completed';
    reason = 'Checkout completed';
  } else if (eventType === 'invoice.payment_failed' && statusChanged && toStatus === 'past_due') {
    type = 'payment_failed';
    reason = 'Payment failed';
  } else if (eventType === 'invoice.paid' && statusChanged && toStatus === 'active') {
    type = 'payment_succeeded';
    reason = 'Payment successful';
  } else if (planChanged) {
    type = 'plan_changed';
    reason = 'Plan changed';
  } else if (statusChanged && row.status === 'trialing' && toStatus === 'active') {
    type = 'trial_ended';
    reason = 'Trial ended';
  }

  return {
    eventType: type,
    fromPlanId: row.planId ?? null,
    toPlanId: next.planId ?? row.planId ?? null,
    fromStatus: row.status ?? null,
    toStatus,
    reason,
    // The id is gone from the row, so it is kept here
    ...(detached && { metadata: { previousSubscriptionId: row.stripeSubscriptionId } })
  };
}

/**
 * @param {Object} deps
 * @param {Object} deps.db - Prisma client (or a stand-in with the same calls)
 * @param {(subscriptionId: string) => Promise<Object>} deps.fetchSubscription - Reads a subscription from Stripe
 * @param {(priceId: string) => Promise<Object|null>} deps.getPlanFromPriceId
 * @param {(organizationId: string) => void} [deps.onOrganizationChanged] - Called after a committed change
 * @param {() => Date} [deps.now]
 * @param {{ error: Function }} [deps.log]
 * @returns {{ processEvent: Function, syncSubscription: Function, createRow: Function, takeOver: Function, forgetUnknown: Function }}
 */
export function createWebhookProcessor({ db, fetchSubscription, getPlanFromPriceId, onOrganizationChanged, now, log = console }) {
  const clock = now || (() => new Date());

  async function currentSubscription(subscriptionId) {
    try {
      return await fetchSubscription(subscriptionId);
    } catch (error) {
      // Stripe does not know this subscription: nothing to bring in line
      if (error?.code === 'resource_missing') return null;
      throw new RetryableWebhookError('stripe_request_failed', error?.code || error?.type);
    }
  }

  /**
   * Why a row that does not hold this subscription may not take it, or null.
   * A subscription only ever changes the row that holds it. An organization
   * named in metadata is used only to attach a live subscription to a row
   * that holds none and belongs to the same Stripe customer.
   * HOLDS_ANOTHER is the answer only when nothing else stands in the way.
   */
  function attachRefusal(row, subscription) {
    if (!row) return 'no_matching_row';
    if (row.stripeSubscriptionId === subscription.id) return null; // attached since we looked
    if (!row.stripeCustomerId || row.stripeCustomerId !== stripeId(subscription.customer)) return 'customer_mismatch';
    if (!LIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)) return 'subscription_not_live';
    return row.stripeSubscriptionId ? HOLDS_ANOTHER : null;
  }

  const isClosed = async organizationId => !(await db.organizations.findFirst({ where: openOrganization(organizationId), select: { id: true } }));

  /**
   * In the transaction that attaches a subscription: a deactivation at the same
   * moment waits for it, and then finds and ends what was attached. When the
   * deactivation was first, nothing is attached.
   */
  async function holdOpen(tx, organizationId) {
    const held = await tx.organizations.updateMany({ where: openOrganization(organizationId), data: { id: organizationId } });
    if (held.count !== 1) throw new RetryableWebhookError('row_changed_meanwhile');
  }

  /** Stripe charges for an organization that stays closed: somebody has to look at it. */
  async function refusePayment(event, row, organizationId, subscriptionId) {
    log.error('[BILLING] live subscription at Stripe for a deactivated organization, not attached', { organizationId, subscriptionId });
    if (row) {
      const eventType = 'paid_while_deactivated';
      const earlier = await db.subscription_history.findMany({ where: { subscriptionId: row.id, eventType } });
      if (!earlier.some(entry => entry.metadata?.stripeSubscriptionId === subscriptionId)) {
        await writeChange(row, {}, {
          eventType,
          fromPlanId: row.planId ?? null,
          toPlanId: row.planId ?? null,
          fromStatus: row.status ?? null,
          toStatus: row.status,
          reason: 'Live subscription at Stripe, not attached: the organization is deactivated',
          metadata: { stripeSubscriptionId: subscriptionId }
        }, event);
      }
    }
    return ignored(DEACTIVATION);
  }

  // Who and what a history entry names: the webhook's event, or the person or step that asked
  const author = event => ({
    changedBy: event.changedBy || 'stripe_webhook',
    changedByRole: event.changedByRole || 'system'
  });
  const origin = event => (event.id ? { stripeEventId: event.id, stripeEventType: event.type } : { source: event.type });

  async function writeChange(row, next, history, event) {
    const changedFields = Object.keys(next).filter(key => TRACKED_FIELDS.includes(key) && !sameValue(row[key], next[key]));
    if (changedFields.length === 0 && !history) return false;

    const data = {};
    for (const key of changedFields) data[key] = next[key];

    // An entry that comes without a change still marks the row, so that two at once don't both write it
    if (changedFields.length === 0) data.updatedAt = clock();

    await db.$transaction(async tx => {
      if (data.stripeSubscriptionId) await holdOpen(tx, row.organizationId);
      // Only write if the row is still the one that was read
      const result = await tx.subscriptions.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data
      });
      if (result.count !== 1) {
        throw new RetryableWebhookError('row_changed_meanwhile');
      }
      if (history) {
        await tx.subscription_history.create({
          data: {
            subscriptionId: row.id,
            ...history,
            ...author(event),
            metadata: { ...origin(event), ...(history.metadata || {}) }
          }
        });
      }
    });

    if (onOrganizationChanged) onOrganizationChanged(row.organizationId);
    return true;
  }

  /**
   * Brings the row of one subscription in line with Stripe. The row first, then
   * Stripe: a change after our read shows up as a changed row when we write.
   *
   * @param {Object} event - A Stripe event, or `{ type, changedBy, changedByRole }` for another caller;
   *   `entry` is the history entry of a change that the caller already made at Stripe
   * @param {string} subscriptionId
   * @param {string|null} [organizationIdFallback] - From the checkout session, used only when the
   *   subscription at Stripe names no organization
   * @returns {Promise<{ outcome: string, reason?: string, note?: string, periodMissing?: boolean }>}
   */
  async function syncSubscription(event, subscriptionId, organizationIdFallback) {
    const held = await db.subscriptions.findFirst({ where: { stripeSubscriptionId: subscriptionId } });
    const subscription = await currentSubscription(subscriptionId);
    if (!subscription) return ignored('subscription_not_found_in_stripe');
    if (held) return bringInLine(event, held, subscription);

    const organizationId = subscription.metadata?.organizationId || organizationIdFallback;
    const row = organizationId ? await db.subscriptions.findUnique({ where: { organizationId } }) : null;
    const refusal = attachRefusal(row, subscription);
    if (refusal === HOLDS_ANOTHER) {
      // One that ended makes room, and only Stripe says whether it did
      const earlier = await syncSubscription(event, row.stripeSubscriptionId, null);
      // Not finding it is not an end: nothing is cleared, and Stripe sends the event again
      if (earlier.reason === 'subscription_not_found_in_stripe') throw new RetryableWebhookError('held_subscription_unknown');
      const rowNow = await db.subscriptions.findUnique({ where: { organizationId } });
      if (rowNow?.stripeSubscriptionId && rowNow.stripeSubscriptionId !== subscriptionId) return ignored(refusal);
      return syncSubscription(event, subscriptionId, organizationIdFallback);
    }
    if (refusal) return ignored(refusal);
    if (await isClosed(organizationId)) return refusePayment(event, row, organizationId, subscriptionId);

    // Only Stripe's answer told us which row, so that answer is older than the row: ask again
    const latest = await currentSubscription(subscriptionId);
    if (!latest) return ignored('subscription_not_found_in_stripe');
    const refusalNow = attachRefusal(row, latest);
    if (refusalNow) return ignored(refusalNow);
    return bringInLine(event, row, latest);
  }

  /** Writes the row as the subscription is now; `takenOver` holds what else changes with it. */
  async function bringInLine(event, row, subscription, takenOver = null) {
    const { priceId } = subscriptionPrice(subscription);
    const plan = priceId ? await getPlanFromPriceId(priceId) : null;

    const next = { ...nextRowState(row, subscription, plan, clock()), ...takenOver };
    let history = historyFor(row, next, event.type);
    if (event.entry) {
      // What a person did is always in the history, also when an event stored the change first
      history = { fromStatus: row.status ?? null, toStatus: next.status ?? row.status, ...event.entry };
    }
    if (takenOver) {
      // Always in the history, with what the row held before
      history = {
        ...(history ?? { eventType: 'synced', fromPlanId: row.planId, toPlanId: next.planId, fromStatus: row.status, toStatus: next.status }),
        reason: 'Subscription taken over from another Stripe customer or subscription',
        metadata: { previousCustomerId: row.stripeCustomerId ?? null, previousSubscriptionId: row.stripeSubscriptionId ?? null }
      };
    }

    // The trial reminder changes nothing by itself: keep one audit entry per trial end
    if (!history && event.type === 'customer.subscription.trial_will_end') {
      const trialEnd = typeof subscription.trial_end === 'number' ? subscription.trial_end : null;
      const earlier = await db.subscription_history.findMany({
        where: { subscriptionId: row.id, eventType: 'trial_ending' }
      });
      const alreadyRecorded = earlier.some(entry => (entry.metadata?.trialEnd ?? null) === trialEnd);
      if (!alreadyRecorded) {
        const status = next.status ?? row.status;
        history = {
          eventType: 'trial_ending',
          fromPlanId: row.planId ?? null,
          toPlanId: next.planId ?? row.planId ?? null,
          fromStatus: row.status ?? null,
          toStatus: status,
          reason: 'Trial period ending soon',
          metadata: { trialEnd }
        };
      }
    }

    const changed = await writeChange(row, next, history, event);
    const result = { outcome: changed ? 'updated' : 'unchanged' };
    // A price no plan is linked to: the plan is left as it is
    if (priceId && !plan) result.note = 'unknown_price';
    if (!ENDED_SUBSCRIPTION_STATUSES.includes(subscription.status)) {
      const period = subscriptionPeriod(subscription);
      if (!period.start || !period.end) result.periodMissing = true;
    }
    return result;
  }

  /**
   * First row of an organization that has none, for a live subscription that
   * names it. The webhook never creates a row; the return from a checkout and
   * the "Sync from Stripe" button do.
   */
  async function createRow(event, subscriptionId, organizationId) {
    const subscription = await currentSubscription(subscriptionId);
    if (!subscription) return ignored('subscription_not_found_in_stripe');
    if (!namesOrganization(subscription.metadata, organizationId)) return ignored('names_another_organization');
    if (!LIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)) return ignored('subscription_not_live');

    if (await isClosed(organizationId)) return refusePayment(event, null, organizationId, subscriptionId);

    const { priceId } = subscriptionPrice(subscription);
    const plan = priceId ? await getPlanFromPriceId(priceId) : null;
    if (!plan) return ignored('unknown_price');

    const data = nextRowState({}, subscription, plan, clock());
    if (!data.currentPeriodStart || !data.currentPeriodEnd) return ignored('period_missing');

    await db.$transaction(async tx => {
      await holdOpen(tx, organizationId);
      const row = await tx.subscriptions.create({
        data: { organizationId, stripeCustomerId: stripeId(subscription.customer), ...data }
      });
      await tx.subscription_history.create({
        data: {
          subscriptionId: row.id,
          ...historyFor({}, data, event.type),
          ...author(event),
          metadata: origin(event)
        }
      });
    });
    if (onOrganizationChanged) onOrganizationChanged(organizationId);
    return { outcome: 'updated' };
  }

  /**
   * Replaces what a row holds by a live subscription of the same organization,
   * together with its customer, in one write. Only the "Sync from Stripe"
   * button does this, after Stripe said that the row holds no live one. The
   * write counts only while the row is still the one that was looked at.
   */
  async function takeOver(event, subscriptionId, row) {
    if (row.status === 'suspended') return ignored('suspended');
    const subscription = await currentSubscription(subscriptionId);
    if (!subscription) return ignored('subscription_not_found_in_stripe');
    if (!belongsToOrganization(subscription, row.organizationId, row.stripeCustomerId)) return ignored('names_another_organization');
    if (!LIVE_SUBSCRIPTION_STATUSES.includes(subscription.status)) return ignored('subscription_not_live');

    const stripeCustomerId = stripeId(subscription.customer);
    const holders = await Promise.all([
      db.subscriptions.findFirst({ where: { stripeSubscriptionId: subscription.id } }),
      db.subscriptions.findFirst({ where: { stripeCustomerId } })
    ]);
    if (holders.some(holder => holder && holder.id !== row.id)) return ignored('held_by_another_organization');
    if (await isClosed(row.organizationId)) return refusePayment(event, row, row.organizationId, subscriptionId);

    return bringInLine(event, row, subscription, { stripeCustomerId });
  }

  /**
   * Clears a stored subscription that Stripe just said it does not know, and
   * keeps the status. Not finding it is not an end: the id may be from another
   * Stripe account, so no webhook ever does this.
   */
  async function forgetUnknown(event, row) {
    await writeChange(row, { stripeSubscriptionId: null, stripePriceId: null }, {
      eventType: 'synced',
      fromPlanId: row.planId ?? null,
      toPlanId: row.planId ?? null,
      fromStatus: row.status ?? null,
      toStatus: row.status,
      reason: 'Stripe subscription not found — stale Stripe ID cleared, new checkout required',
      metadata: { previousSubscriptionId: row.stripeSubscriptionId }
    }, event);
  }

  async function processOnce(event) {
    const object = event?.data?.object;
    const type = event?.type;

    if (type === 'checkout.session.completed') {
      const subscriptionId = stripeId(object?.subscription);
      if (!subscriptionId) return ignored('no_subscription_reference');
      return syncSubscription(event, subscriptionId, object?.metadata?.organizationId);
    }

    if (SUBSCRIPTION_EVENTS.includes(type)) {
      const subscriptionId = stripeId(object);
      if (!subscriptionId) return ignored('no_subscription_reference');
      return syncSubscription(event, subscriptionId, null);
    }

    if (INVOICE_EVENTS.includes(type)) {
      const subscriptionId = invoiceSubscriptionId(object);
      if (!subscriptionId) return ignored('no_subscription_reference');
      return syncSubscription(event, subscriptionId, null);
    }

    return ignored('unhandled_event_type');
  }

  /** Overtaken more than twice, it fails, and Stripe sends the event again. */
  const processEvent = event => retryWhenOvertaken(() => processOnce(event));

  return { processEvent, syncSubscription, createRow, takeOver, forgetUnknown };
}
