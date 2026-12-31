/**
 * Every setting (environment variable) the app reads, by name. Never a value.
 *
 * tests/unit/environment.test.mjs compares this list with the code and with docs/keys.md.
 * A new setting starts here, then in docs/keys.md, then on the host.
 *
 * needed   'always': without it the app does not work online
 *          'part':   without it only the part named in `use` stops
 *          'optional': there is a default, or nothing depends on it
 * secret   true: never sent to a browser, a log, an issue or a chat
 * browser  true: its value is visible to everyone who opens the site
 * setBy    'host': the host or the command that starts the app sets it, nobody types it in
 * unread   true: in docs/keys.md, and nothing in the code reads it today
 */
export const SETTINGS = {
  // The app itself
  DATABASE_URL: { use: 'The database', needed: 'always', secret: true },
  NEXT_PUBLIC_APP_URL: { use: "The app's own address, in links, emails and the return from a payment. Default: this computer", needed: 'always', browser: true },
  SESSION_SECRET: { use: 'Signs the session and encrypts the cookie with the chosen organization. At least 32 characters. A change asks people to sign in again', needed: 'always', secret: true },
  PLATFORM_ADMIN_USER_IDS: { use: 'The accounts allowed into the owner console', needed: 'part' },
  REACT_APP_VERSION: { use: 'A version number for screens. No screen shows it', needed: 'optional', browser: true },
  NODE_ENV: { use: 'Production, or on a developer\'s computer', needed: 'optional', setBy: 'host' },
  VERCEL_ENV: { use: 'Which environment this is: written on what the app makes at Stripe. Missing in production: counts as production', needed: 'optional', setBy: 'host' },
  PORT: { use: 'The port on this computer, for the default address', needed: 'optional', setBy: 'host' },

  // Sign-in: WorkOS
  WORKOS_API_KEY: { use: 'Sign-in, people and organizations', needed: 'always', secret: true },
  WORKOS_CLIENT_ID: { use: 'Sign-in', needed: 'always' },
  NEXT_PUBLIC_WORKOS_REDIRECT_URI: { use: 'Where a person returns after signing in', needed: 'always', browser: true },
  WORKOS_COOKIE_PASSWORD: { use: 'On a developer\'s computer: in place of SESSION_SECRET when that is not set', needed: 'optional', secret: true },
  WORKOS_CUSTOM_DOMAIN: { use: 'Usage page: whether we pay for a custom domain', needed: 'optional' },
  WORKOS_AUDIT_LOGS: { use: 'Usage page: whether we pay for audit logs', needed: 'optional' },

  // Payments: Stripe. The plan check loads it on almost every route
  STRIPE_SECRET_KEY: { use: 'Subscriptions and checkout', needed: 'always', secret: true },
  STRIPE_WEBHOOK_SECRET: { use: 'Messages from Stripe about payments', needed: 'part', secret: true },
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: { use: 'Payment forms inside the app. Checkout happens on Stripe\'s own page', needed: 'optional', browser: true, unread: true },

  // Email: Resend
  RESEND_API_KEY: { use: 'Every email the app sends', needed: 'part', secret: true },
  RESEND_WEBHOOK_SECRET: { use: 'Messages from Resend about delivered and returned emails', needed: 'part', secret: true },
  RESEND_FROM_EMAIL: { use: 'The sender of most emails', needed: 'optional' },
  RESEND_SUPPORT_EMAIL: { use: 'The sender of support emails', needed: 'optional' },
  RESEND_SECURITY_EMAIL: { use: 'The sender of security emails', needed: 'optional' },
  RESEND_TO_EMAIL: { use: 'Who receives the contact form', needed: 'optional' },
  RESEND_FREE_LIMIT: { use: 'Usage page: emails included per month', needed: 'optional' },

  // Files: Cloudflare R2
  CLOUDFLARE_ACCOUNT_ID: { use: 'Saving images and logos', needed: 'part' },
  R2_TOKEN: { use: 'Saving images and logos', needed: 'part', secret: true },
  R2_ACCESS_KEY_ID: { use: 'Usage page: the size of the storage', needed: 'part' },
  R2_SECRET_ACCESS_KEY: { use: 'Usage page: the size of the storage', needed: 'part', secret: true },
  R2_REGION: { use: 'Read only by a file that nothing loads', needed: 'optional' },

  // Google
  GOOGLE_MAPS_API_KEY: { use: 'The map, address search and place photos', needed: 'part', browser: true },
  GOOGLE_GEMINI_API_KEY: { use: 'The AI summary of a day', needed: 'part', secret: true },
  GOOGLE_SERVICE_ACCOUNT_KEY: { use: 'Survey results from Google Forms', needed: 'part', secret: true },
  GOOGLE_CALENDAR_CLIENT_ID: { use: 'Google Calendar', needed: 'part' },
  GOOGLE_CALENDAR_CLIENT_SECRET: { use: 'Google Calendar', needed: 'part', secret: true },
  GOOGLE_CALENDAR_REDIRECT_URI: { use: 'Google Calendar', needed: 'part' },

  // Microsoft
  MICROSOFT_CALENDAR_CLIENT_ID: { use: 'Microsoft calendar', needed: 'part' },
  MICROSOFT_CALENDAR_CLIENT_SECRET: { use: 'Microsoft calendar', needed: 'part', secret: true },
  MICROSOFT_CALENDAR_REDIRECT_URI: { use: 'Microsoft calendar', needed: 'part' },
  MICROSOFT_CALENDAR_TENANT_ID: { use: 'Microsoft calendar: which Microsoft accounts may connect. Default: all', needed: 'optional' },
  CALENDAR_TOKEN_ENCRYPTION_KEY: { use: 'Encrypts the calendar connections. A change asks people to connect again', needed: 'part', secret: true },

  // Usage page: Neon
  NEON_API_KEY: { use: 'Usage page: the database', needed: 'part', secret: true },
  NEON_PROJECT_ID: { use: 'Usage page: the database', needed: 'part' },
  NEON_ORG_ID: { use: 'Usage page: the database', needed: 'optional' },
  NEON_COMPUTE_LIMIT: { use: 'Usage page: compute hours included', needed: 'optional' },
  NEON_STORAGE_LIMIT: { use: 'Usage page: storage included', needed: 'optional' },
  NEON_BRANCH_LIMIT: { use: 'Usage page: branches included', needed: 'optional' },
  NEON_NETWORK_LIMIT: { use: 'Usage page: network transfer included', needed: 'optional' },
};
