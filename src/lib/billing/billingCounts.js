/**
 * How many organizations are in each billing state, for the owner console. Numbers only, no names.
 * Deleted and deactivated organizations are not counted.
 */

import { Prisma } from '@prisma/client';
import { queryWithTimeLimit } from '../prisma/limitedQuery.js';

/** Shown in this order; a status that is not listed comes last, under its own name */
const ORDER = ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete', 'canceled', 'suspended', null];
const placeOf = (status) => (ORDER.includes(status) ? ORDER.indexOf(status) : ORDER.length);
/** Only these two are open without anything at Stripe, so only they are told apart */
const TOLD_APART = ['active', 'trialing'];

/**
 * @param {Object} db - The Prisma client
 * @returns {Promise<Array<{ status: string|null, atStripe: boolean|null, organizations: number }>>}
 *   `status` is null without a subscription. `atStripe`: whether there is a subscription at Stripe,
 *   null where that is not told apart
 */
export async function countBillingStates(db) {
  const rows = await queryWithTimeLimit(db, Prisma.sql`
    SELECT s."status" AS "status", COUNT(*) AS "organizations", COUNT(NULLIF(s."stripeSubscriptionId", '')) AS "atStripe"
    FROM "organizations" o
    LEFT JOIN "subscriptions" s ON s."organizationId" = o."id"
    WHERE o."deletedAt" IS NULL AND COALESCE(o."status", 'active') <> 'inactive'
    GROUP BY s."status"
  `);
  return rows
    .map((row) => ({ status: row.status, all: Number(row.organizations), atStripe: Number(row.atStripe) }))
    .sort((a, b) => placeOf(a.status) - placeOf(b.status) || (a.status ?? '').localeCompare(b.status ?? ''))
    .flatMap(({ status, all, atStripe }) => (TOLD_APART.includes(status)
      ? [{ status, atStripe: true, organizations: atStripe }, { status, atStripe: false, organizations: all - atStripe }]
      : [{ status, atStripe: null, organizations: all }]))
    .filter(({ organizations }) => organizations > 0);
}
