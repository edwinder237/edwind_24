/**
 * Brings one organization's subscription in line with Stripe, by the webhook's
 * rules: which row a subscription may change, what is stored, and what an
 * administrator's suspension keeps. This module only decides WHICH subscription
 * is looked at; webhookProcessor.js does the rest.
 *
 * Finding nothing at Stripe changes nothing here.
 *
 * Everything is passed in, which lets the tests run without a network.
 */

import { belongsToOrganization } from './stripeEnvironment.js';
import { LIVE_SUBSCRIPTION_STATUSES, stripeId } from './stripeShapes.js';

const ATTEMPTS = 3;

/** The webhook, or a second click, wrote the row between our read and our write. */
const wasOvertaken = error => error?.reason === 'row_changed_meanwhile' || error?.code === 'P2002';

/** Looks again when overtaken: the webhook and the return from a checkout often arrive together. */
async function retryWhenOvertaken(run) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt === ATTEMPTS || !wasOvertaken(error)) throw error;
    }
  }
}

/**
 * @param {Object} deps
 * @param {Object} deps.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} deps.processor - From createWebhookProcessor
 * @param {(customerId: string) => Promise<Object[]>} deps.listSubscriptions - A customer's subscriptions, not the ended ones
 * @param {(organizationId: string) => Promise<string[]>} deps.findCustomerIds - Every Stripe customer that names the organization
 */
export function createOrganizationSync({ db, processor, listSubscriptions, findCustomerIds }) {
  const rowOf = organizationId => db.subscriptions.findUnique({ where: { organizationId } });

  async function subscriptionsOf(customerId) {
    try {
      return await listSubscriptions(customerId);
    } catch (error) {
      // Stripe does not know this customer
      if (error?.code === 'resource_missing') return [];
      throw error;
    }
  }

  async function liveSubscription(customerIds, wanted) {
    const subscriptions = (await Promise.all(customerIds.map(subscriptionsOf))).flat().filter(wanted);
    for (const status of LIVE_SUBSCRIPTION_STATUSES) {
      const found = subscriptions.find(subscription => subscription.status === status);
      if (found) return found;
    }
    return null;
  }

  /**
   * @param {string} organizationId
   * @param {Object} caller - `{ type, changedBy, changedByRole }` for the history
   * @param {{ everyCustomer?: boolean }} [options] - For the "Sync from Stripe" button: also look at every
   *   other customer made for the organization. This sets up an organization without a row, and takes over a
   *   live subscription when the row holds none. Never for an organization an administrator suspended.
   * @returns {Promise<{ outcome: 'updated'|'unchanged'|'ended'|'nothing_found', reason?: string, note?: string, periodMissing?: boolean }>}
   */
  async function syncOrganization(organizationId, caller, { everyCustomer = false } = {}) {
    let row = await rowOf(organizationId);
    // The answer when no other subscription is attached
    let known = null;

    // A stored subscription is looked at by its own id, whatever its status
    if (row?.stripeSubscriptionId) {
      const looked = row.stripeSubscriptionId;
      const result = await processor.syncSubscription(caller, looked, null);
      const unknownAtStripe = result.outcome === 'ignored';
      row = await rowOf(organizationId);

      if (row?.stripeSubscriptionId) {
        known = unknownAtStripe ? { outcome: 'nothing_found', reason: result.reason } : result;
        const holdsLive =
          LIVE_SUBSCRIPTION_STATUSES.includes(row.status) && !(unknownAtStripe && row.stripeSubscriptionId === looked);
        if (holdsLive || !everyCustomer) return known;
      } else {
        // Stripe says that very subscription ended; there may be a newer one
        known = { outcome: 'ended' };
      }
    }

    const nothing = reason => known ?? { outcome: 'nothing_found', reason };
    if (!row && !everyCustomer) return nothing('no_row');

    const stored = row?.stripeCustomerId;
    const belongs = subscription => belongsToOrganization(subscription, organizationId, stored);
    let subscription = stored ? await liveSubscription([stored], belongs) : null;
    let others = [];
    if (!subscription && everyCustomer && row?.status !== 'suspended') {
      others = (await findCustomerIds(organizationId)).filter(id => id !== stored);
      subscription = await liveSubscription(others, belongs);
    }
    if (!subscription) return nothing(stored || others.length > 0 ? 'no_live_subscription' : 'no_customer');

    let result;
    if (!row) {
      result = await processor.createRow(caller, subscription.id, organizationId);
    } else if (!row.stripeSubscriptionId && stripeId(subscription.customer) === stored) {
      result = await processor.syncSubscription(caller, subscription.id, organizationId);
    } else {
      result = await processor.takeOver(caller, subscription.id, row);
    }
    return result.outcome === 'ignored' ? nothing(result.reason) : result;
  }

  /**
   * After a checkout: attaches the subscription that was just paid.
   *
   * @returns {Promise<{ attached: boolean, planId?: string, reason?: string }>}
   */
  async function attachFromCheckout({ organizationId, subscriptionId, caller }) {
    const row = await rowOf(organizationId);
    let result;
    if (!row) {
      result = await processor.createRow(caller, subscriptionId, organizationId);
    } else {
      // An earlier subscription that ended makes room; one that is still running stays
      if (row.stripeSubscriptionId && row.stripeSubscriptionId !== subscriptionId) {
        await processor.syncSubscription(caller, row.stripeSubscriptionId, null);
      }
      result = await processor.syncSubscription(caller, subscriptionId, organizationId);
    }

    const stored = await rowOf(organizationId);
    return stored?.stripeSubscriptionId === subscriptionId
      ? { attached: true, planId: stored.planId }
      : { attached: false, reason: result.reason };
  }

  return {
    syncOrganization: (...args) => retryWhenOvertaken(() => syncOrganization(...args)),
    attachFromCheckout: (...args) => retryWhenOvertaken(() => attachFromCheckout(...args))
  };
}
