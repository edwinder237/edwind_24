/**
 * The starting subscription of an organisation that is made in an onboarding. The database client is
 * passed in, for tests.
 */
import { reasonOf } from '../users/newUsers.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * One per organisation, for the plan that was chosen. At a retry the one there is stays; when another
 * plan was chosen since, and nothing was paid, it becomes that one.
 * @returns {Promise<Object|null>}
 */
export async function createStartingSubscription(db, { organizationId, planId, userId, reason = 'Onboarding', now = Date.now() }) {
  const existing = await db.subscriptions.findUnique({ where: { organizationId } });
  if (existing && (existing.planId === planId || existing.stripeSubscriptionId)) return existing;
  const plan = await db.subscription_plans.findUnique({ where: { planId } });
  if (!plan) return existing ?? null;

  const isTrial = planId === 'professional';
  const trialEnd = isTrial ? new Date(now + 14 * DAY) : null;
  const data = {
    planId,
    status: isTrial ? 'trialing' : 'active',
    currentPeriodStart: new Date(now),
    currentPeriodEnd: trialEnd ?? new Date(now + 365 * DAY),
    trialStart: isTrial ? new Date(now) : null,
    trialEnd,
  };
  const subscription = existing
    ? await db.subscriptions.update({ where: { id: existing.id }, data })
    : await db.subscriptions.create({ data: { organizationId, ...data } });
  try {
    await db.subscription_history.create({
      data: {
        subscriptionId: subscription.id,
        eventType: existing ? 'plan_changed' : isTrial ? 'trial_started' : 'created',
        ...(existing && { fromPlanId: existing.planId, fromStatus: existing.status }),
        toPlanId: planId,
        toStatus: data.status,
        reason,
        changedBy: userId,
      },
    });
  } catch (error) {
    console.error('The history of a subscription could not be written:', reasonOf(error));
  }
  return subscription;
}
