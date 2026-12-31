/**
 * Which environment a Stripe customer or subscription was made in.
 *
 * Several environments can use one Stripe account, and a copy of the database
 * carries the same organization ids. What this server writes to Stripe says
 * where it was made, so one environment does not take over another's customer.
 *
 * No imports, so unit tests load this directly.
 */

const PRODUCTION = 'production';

// The host's names for what is not production. Only these exact words count.
const NOT_PRODUCTION = ['preview', 'development'];

/**
 * 'preview' or 'development' only when the host says exactly that. Otherwise a
 * production build is production, also when the host's value is missing or
 * unknown: production must never miss its own customers. 'local' is the rest.
 */
export function currentEnvironment({ host = process.env.VERCEL_ENV, node = process.env.NODE_ENV } = {}) {
  if (NOT_PRODUCTION.includes(host)) return host;
  return node === PRODUCTION ? PRODUCTION : 'local';
}

/** The line to log at start when production has to be assumed, or null. */
export function environmentWarning({ host = process.env.VERCEL_ENV, node = process.env.NODE_ENV } = {}) {
  if (currentEnvironment({ host, node }) !== PRODUCTION || host === PRODUCTION) return null;
  return 'VERCEL_ENV is missing or unknown: Stripe customers are handled as production';
}

const warning = environmentWarning();
if (warning) console.warn(warning);

/** Metadata for everything this server makes at Stripe for an organization. */
export function stripeMetadata(organizationId, extra = {}) {
  return { ...extra, organizationId, environment: currentEnvironment() };
}

/** What carries no environment was made before this was written down: by production. */
export function madeHere(metadata) {
  return (metadata?.environment || PRODUCTION) === currentEnvironment();
}

/** Whether metadata names exactly this organization, in this environment. */
export function namesOrganization(metadata, organizationId) {
  return Boolean(organizationId) && metadata?.organizationId === organizationId && madeHere(metadata);
}

/** Whether metadata says somebody else: another organization, or another environment. No mark at all does not. */
export function namesSomebodyElse(metadata, organizationId) {
  return !madeHere(metadata) || (Boolean(metadata?.organizationId) && metadata.organizationId !== organizationId);
}

/** The answer when a stored id turns out to be somebody else's, for whoever wanted to change something */
export const NOT_THIS_ORGANIZATIONS = 'At Stripe, this billing account is marked as another organization\'s or another environment\'s. Nothing was changed.';

/** The same when Stripe doesn't know the stored customer */
export const CUSTOMER_UNKNOWN = 'Stripe doesn\'t know the customer stored for this organization, so there is no billing page to open. Please contact support.';

/**
 * Whether a subscription is this organization's. On the customer stored for the
 * organization, one that names nobody counts too. The check before a checkout
 * and the sync both use this, so what stops a payment can also be synced.
 */
export function belongsToOrganization(subscription, organizationId, storedCustomerId) {
  const { metadata, customer } = subscription;
  if (namesOrganization(metadata, organizationId)) return true;
  const onStoredCustomer = Boolean(storedCustomerId) && (customer?.id ?? customer) === storedCustomerId;
  return onStoredCustomer && !metadata?.organizationId && madeHere(metadata);
}
