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

import { belongsToOrganization, namesOrganization, namesSomebodyElse } from './stripeEnvironment.js';
import { ENDED_SUBSCRIPTION_STATUSES, LIVE_SUBSCRIPTION_STATUSES, stripeId } from './stripeShapes.js';
import { DEACTIVATION, retryWhenOvertaken } from './webhookProcessor.js';

/** Stripe does not know what is stored for an organization, so nobody can say whether it is still charged. */
export class NothingKnownError extends Error {
  constructor() {
    super('Stripe does not know the stored customer');
    this.name = 'NothingKnownError';
  }
}

/**
 * @param {Object} deps
 * @param {Object} deps.db - Prisma client (or a stand-in with the same calls)
 * @param {Object} deps.processor - From createWebhookProcessor
 * @param {(customerId: string) => Promise<Object[]>} deps.listSubscriptions - A customer's subscriptions, not the ended ones
 * @param {(organizationId: string) => Promise<string[]>} deps.findCustomerIds - Every Stripe customer that names the organization
 * @param {(subscriptionId: string) => Promise<Object>} deps.fetchSubscription - A subscription as Stripe has it
 * @param {(subscriptionId: string) => Promise<Object>} deps.cancelSubscription - Ends a subscription at Stripe at once
 * @param {(customerId: string) => Promise<Object>} deps.fetchCustomer - A customer as Stripe has it
 * @param {(customerId: string) => Promise<Object>} deps.deleteCustomer - Deletes a customer, and with it all of its subscriptions
 * @param {{ list: Function, cancel: Function }} deps.schedulesToStart - A customer's subscriptions that start later, and canceling one
 * @param {{ listOpen: Function, close: Function }} deps.paymentPages - A customer's open checkout sessions, and closing one
 */
export function createOrganizationSync({ db, processor, listSubscriptions, findCustomerIds, fetchSubscription, cancelSubscription, fetchCustomer, deleteCustomer, schedulesToStart, paymentPages }) {
  const rowOf = organizationId => db.subscriptions.findUnique({ where: { organizationId } });

  /** What a call to Stripe answers, or `otherwise` when Stripe does not know what it is about */
  async function unlessUnknown(call, otherwise) {
    try {
      return await call;
    } catch (error) {
      if (error?.code === 'resource_missing') return otherwise;
      throw error;
    }
  }

  const subscriptionsOf = customerId => unlessUnknown(listSubscriptions(customerId), []);

  /** The stored customer and every other one made for the organization */
  async function customersOf(organizationId) {
    const stored = (await rowOf(organizationId))?.stripeCustomerId;
    return [...new Set([stored, ...(await findCustomerIds(organizationId))].filter(Boolean))];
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
    const result = row
      ? await processor.syncSubscription(caller, subscriptionId, organizationId)
      : await processor.createRow(caller, subscriptionId, organizationId);

    const stored = await rowOf(organizationId);
    return stored?.stripeSubscriptionId === subscriptionId
      ? { attached: true, planId: stored.planId }
      : { attached: false, reason: result.reason };
  }

  /**
   * Before a checkout: a stored subscription that ended, or that Stripe does
   * not know, makes room for a new one.
   *
   * @returns {Promise<boolean>} False when the stored one is still running
   */
  async function makeRoomForCheckout(organizationId, caller) {
    const row = await rowOf(organizationId);
    if (!row?.stripeSubscriptionId) return true;
    const { reason } = await processor.syncSubscription(caller, row.stripeSubscriptionId, null);
    if (reason === 'subscription_not_found_in_stripe') await processor.forgetUnknown(caller, row);
    return !(await rowOf(organizationId))?.stripeSubscriptionId;
  }

  /**
   * After a plan was changed at Stripe: stores what Stripe has now, by the
   * webhook's rules, with who changed it.
   *
   * @param {{ subscriptionId: string, organizationId: string, changedBy: string, changedByRole: string, entry: Object }} change
   * @returns {Promise<Object|null>} The row as stored
   */
  async function storePlanChange({ subscriptionId, organizationId, changedBy, changedByRole, entry }) {
    await processor.syncSubscription({ type: 'plan_change', changedBy, changedByRole, entry }, subscriptionId, null);
    return rowOf(organizationId);
  }

  /**
   * Closes the payment pages that are still open at Stripe, so that nobody pays
   * for an organization that was just deactivated. Those of the stored customer
   * and of every other customer made for the organization.
   *
   * @returns {Promise<{ closed: number, failed: number }>} `failed`: paid or closed at that moment, or refused
   */
  async function closePaymentPages(organizationId) {
    const customers = await customersOf(organizationId);
    const pages = (await Promise.all(customers.map(customer => unlessUnknown(paymentPages.listOpen(customer), [])))).flat()
      .filter(page => namesOrganization(page.metadata, organizationId));
    const results = await Promise.allSettled(pages.map(page => paymentPages.close(page.id)));
    const failed = results.filter(({ status }) => status === 'rejected').length;
    return { closed: results.length - failed, failed };
  }

  /**
   * After the platform owner closed the organization: ends its subscription at
   * Stripe and clears it here. From then on nothing is attached any more, and
   * what was attached just before is in the row, so it is ended too.
   *
   * One that is marked as somebody else's is left alone, at Stripe and in the row: a copied
   * database holds the subscriptions of the environment it was copied from. One that Stripe
   * does not know stays in the row too: there is nothing to end as long as Stripe knows the
   * stored customer. When it knows neither, the key may be of another Stripe account.
   *
   * @param {string} organizationId - Already marked as deactivated
   * @param {{ changedBy: string, changedByRole: string }} author
   * @returns {Promise<{ canceled: boolean, left: null|{ id: string, why: 'of_another'|'unknown'|'nothing_known' } }>}
   *   Throws when a subscription may still be running
   */
  async function endForDeactivation(organizationId, author) {
    const row = await rowOf(organizationId);
    const subscriptionId = row?.stripeSubscriptionId;
    if (!subscriptionId) return { canceled: false, left: null };
    const subscription = await unlessUnknown(fetchSubscription(subscriptionId), null);
    if (!subscription) {
      const customer = row.stripeCustomerId ? await unlessUnknown(fetchCustomer(row.stripeCustomerId), null) : null;
      return { canceled: false, left: { id: subscriptionId, why: customer ? 'unknown' : 'nothing_known' } };
    }
    if (namesSomebodyElse(subscription.metadata, organizationId)) return { canceled: false, left: { id: subscriptionId, why: 'of_another' } };

    // Stripe also refuses to end one that has ended already: what the row holds afterwards decides
    let refused = null;
    await cancelSubscription(subscriptionId).catch(error => { refused = error; });
    await retryWhenOvertaken(() => processor.syncSubscription({ ...author, type: DEACTIVATION }, subscriptionId, null));
    if ((await rowOf(organizationId))?.stripeSubscriptionId) throw refused ?? new Error('The subscription is still running at Stripe');
    return { canceled: true, left: null };
  }

  /**
   * Before an organization is deleted: ends everything that could still charge it, because
   * afterwards nobody would see it any more. Its open payment pages, its subscription, and every
   * other subscription, started or still to start, of the customers made for it. What is over
   * counts as ended. It can be repeated.
   *
   * The stored customer is deleted only when it is marked as this organization's and nothing of
   * anybody else is left on it: deleting a customer ends all of its subscriptions.
   *
   * @param {string} organizationId - Already closed, so that nothing new is attached
   * @param {{ changedBy: string, changedByRole: string }} author
   * @returns {Promise<{ isSubscriptionKept: boolean, isCustomerKept: boolean, otherCustomers: number }>} What stays
   *   at Stripe: the stored subscription, the stored customer, and how many other customers made for it.
   *   Throws when something may still charge
   */
  async function endForDeletion(organizationId, author) {
    const { failed } = await closePaymentPages(organizationId);
    if (failed > 0) throw new Error('A payment page is still open at Stripe');

    const { left: storedLeft } = await endForDeactivation(organizationId, author);
    if (storedLeft?.why === 'nothing_known') throw new NothingKnownError();

    const storedId = (await rowOf(organizationId))?.stripeCustomerId;
    const stored = storedId ? await unlessUnknown(fetchCustomer(storedId), null) : null;
    // A deleted customer is still known, so this is a wrong key or another account
    if (storedId && !stored) throw new NothingKnownError();
    const isMarked = namesOrganization(stored?.metadata, organizationId);
    // On a customer that is marked as somebody else's, only what names this organization is its own
    const isOfAnother = Boolean(stored?.metadata?.organizationId) && !isMarked;
    const customers = (await customersOf(organizationId)).filter(id => id !== storedId || (stored && !stored.deleted));

    const running = async () => {
      const found = await Promise.all(customers.map(async customer => {
        const [subscriptions, schedules] = await Promise.all([subscriptionsOf(customer), unlessUnknown(schedulesToStart.list(customer), [])]);
        const owner = customer === storedId && isOfAnother ? null : customer;
        return [
          ...subscriptions.filter(({ status }) => !ENDED_SUBSCRIPTION_STATUSES.includes(status)).map(one => ({ one, end: () => cancelSubscription(one.id) })),
          ...schedules.map(one => ({ one, end: () => schedulesToStart.cancel(one.id) }))
        ].map(entry => ({ ...entry, customer, isOwn: belongsToOrganization(entry.one, organizationId, owner) }));
      }));
      return found.flat();
    };

    let left = await running();
    if (left.some(({ isOwn }) => isOwn)) {
      await Promise.allSettled(left.filter(({ isOwn }) => isOwn).map(({ end }) => end()));
      left = await running();
      if (left.some(({ isOwn }) => isOwn)) throw new Error('A subscription is still running at Stripe');
    }

    const isThere = Boolean(stored && !stored.deleted);
    const isCustomerKept = isThere && (!isMarked || left.some(({ customer }) => customer === storedId));
    if (isThere && !isCustomerKept) await unlessUnknown(deleteCustomer(storedId));
    return { isSubscriptionKept: storedLeft?.why === 'of_another', isCustomerKept, otherCustomers: customers.filter(id => id !== storedId).length };
  }

  return {
    endForDeactivation,
    endForDeletion,
    closePaymentPages,
    storePlanChange: change => retryWhenOvertaken(() => storePlanChange(change)),
    makeRoomForCheckout: (...args) => retryWhenOvertaken(() => makeRoomForCheckout(...args)),
    syncOrganization: (...args) => retryWhenOvertaken(() => syncOrganization(...args)),
    attachFromCheckout: (...args) => retryWhenOvertaken(() => attachFromCheckout(...args))
  };
}
