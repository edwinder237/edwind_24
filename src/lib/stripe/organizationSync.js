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

import { namesOrganization } from './stripeEnvironment.js';
import { LIVE_SUBSCRIPTION_STATUSES } from './stripeShapes.js';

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

  async function liveSubscription(customerIds, wanted = () => true) {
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
   * @param {{ createMissing?: boolean }} [options] - Also set up an organization that has no row yet
   * @returns {Promise<{ outcome: 'updated'|'unchanged'|'ended'|'nothing_found', reason?: string, note?: string, periodMissing?: boolean }>}
   */
  async function syncOrganization(organizationId, caller, { createMissing = false } = {}) {
    let row = await rowOf(organizationId);
    let ended = false;

    // A stored subscription is looked at by its own id, whatever its status
    if (row?.stripeSubscriptionId) {
      const result = await processor.syncSubscription(caller, row.stripeSubscriptionId, null);
      if (result.outcome === 'ignored') return { outcome: 'nothing_found', reason: result.reason };
      row = await rowOf(organizationId);
      if (row?.stripeSubscriptionId) return result;
      // Stripe says that very subscription ended; there may be a newer one
      ended = true;
    }

    const nothing = reason => (ended ? { outcome: 'ended' } : { outcome: 'nothing_found', reason });
    if (!row && !createMissing) return nothing('no_row');

    // Without a row, any customer made for the organization can be the one that paid
    const customerIds = row ? [row.stripeCustomerId].filter(Boolean) : await findCustomerIds(organizationId);
    if (customerIds.length === 0) return nothing('no_customer');

    const subscription = row
      ? await liveSubscription(customerIds)
      : await liveSubscription(customerIds, ({ metadata }) => namesOrganization(metadata, organizationId));
    if (!subscription) return nothing('no_live_subscription');

    const result = row
      ? await processor.syncSubscription(caller, subscription.id, organizationId)
      : await processor.createRow(caller, subscription.id, organizationId);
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
