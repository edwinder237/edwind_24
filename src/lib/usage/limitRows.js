/**
 * The sign-up limits (src/lib/signup/signupLimits.js) keep their counts in usage_logs, under a
 * provider of their own. They are no usage: every page, total, cost and plan limit leaves them out.
 */
export const LIMIT_PROVIDER = 'signup-limit';

/**
 * The provider filter for a query that reads the usage of every provider.
 * @param {string} [provider] - Only this one
 */
export const onlyUsage = (provider) => (provider ? { equals: provider, not: LIMIT_PROVIDER } : { not: LIMIT_PROVIDER });
