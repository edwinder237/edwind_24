/**
 * What the owner console says about an organization that was deactivated.
 *
 * Pure functions over the organization as the console reads it, no imports.
 */

/** Why the stored subscription was left as it is, or undefined: known only for the very one it was said about */
const whyLeft = ({ info, subscription }) =>
  info?.subscriptionLeft && info.subscriptionLeft.id === subscription?.stripeSubscriptionId ? info.subscriptionLeft.why : undefined;

/**
 * What there is to know at Stripe about a deactivated organization, or null.
 *
 * @returns {null|{ severity: 'error'|'info', text: string }}
 */
export function stripeWarning(organization) {
  const { status, subscription } = organization;
  if (status !== 'inactive' || !subscription) return null;
  const id = subscription.stripeSubscriptionId;
  if (id) {
    const why = whyLeft(organization);
    if (why === 'of_another') {
      return { severity: 'info', text: `The subscription ${id} is not this organization's: at Stripe it is marked as another organization's or another environment's. It was left running. Leave it alone in the Stripe dashboard.` };
    }
    if (why === 'unknown') return { severity: 'info', text: `Stripe does not know the subscription ${id}, so there is nothing to end.` };
    if (why === 'nothing_known') {
      return { severity: 'error', text: `Stripe knows neither the customer nor the subscription ${id}, so it may still be charged. Check the Stripe key, then use "Finish the deactivation".` };
    }
    return { severity: 'error', text: `The subscription ${id} was not ended at Stripe and may still be charged. "Finish the deactivation" tries again. Before you cancel it in the Stripe dashboard yourself, check there that it names this organization.` };
  }
  const paid = subscription.history?.find((entry) => entry.eventType === 'paid_while_deactivated');
  return paid
    ? { severity: 'error', text: `On ${new Date(paid.changedAt).toLocaleString()} a payment for this deactivated organization arrived at Stripe (${paid.metadata?.stripeSubscriptionId}). If it is still running there, cancel and refund it, or reactivate the organization.` }
    : null;
}

/** What a deactivation that stopped halfway left undone, in words. Empty when it was finished. */
export function leftToDeactivate(organization) {
  const { status, info, subscription, members = [] } = organization;
  if (status !== 'inactive' || info?.deactivationFinishedAt) return [];
  // A deactivation doesn't touch somebody without a membership, who was invited and never came in,
  // nor somebody who stays on because they also belong elsewhere
  const active = members.filter((member) => member.isActive && !member.staysOn && member.status !== 'no_membership').length;
  const left = [
    subscription?.stripeSubscriptionId && !['of_another', 'unknown'].includes(whyLeft(organization)) && 'the subscription was not ended',
    active > 0 && `${active} ${active === 1 ? 'person is' : 'people are'} still switched on`
  ].filter(Boolean);
  // Started and not finished, with nothing else to see: only the payment pages are left
  return left.length === 0 && info?.deactivationFinishedAt === null ? ['payment pages may still be open at Stripe'] : left;
}
