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

/** 'production' or 'preview' on the host, 'local' anywhere else. */
export function currentEnvironment(env = process.env) {
  return env.VERCEL_ENV || 'local';
}

/** Metadata for everything this server makes at Stripe for an organization. */
export function stripeMetadata(organizationId, extra = {}) {
  return { ...extra, organizationId, environment: currentEnvironment() };
}

/** What carries no environment was made before this was written down: by production. */
export function madeHere(metadata) {
  return (metadata?.environment || PRODUCTION) === currentEnvironment();
}

/** Whether metadata names this organization, in this environment. */
export function namesOrganization(metadata, organizationId) {
  return Boolean(organizationId) && metadata?.organizationId === organizationId && madeHere(metadata);
}
