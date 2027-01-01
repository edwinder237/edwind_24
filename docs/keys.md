# Keys

Names only, never values. Kept by ops in the same step as each key change.

Naming: a key Claude uses is `claude…`; a key an app uses is `app-<project>`.

First filled by the main session at the GOMAD install (2026-12-28), from the names the host lists. No value was read. "Not checked" means nobody has looked yet.

## Keys Claude uses (network secrets)

Not written while the repository is public.

| Key | Host | Lets Claude | How to cut Claude off | Renew by |
| --- | --- | --- | --- | --- |

## Keys the apps use (host environment variables)

Project `edbahn` on Vercel has 35 variables. Every one is set for production, preview and development alike.

| Project | Variables | Comes from | 1Password copy | Can it be remade? | Renew by |
| --- | --- | --- | --- | --- | --- |
| edbahn | `DATABASE_URL` | Neon | Not checked | Not checked | Not recorded |
| edbahn | `DIRECT_URL` (Production only, Sensitive; not set yet) | Neon: the direct address, without the pooler. Used only by migrations in the production build | To do, in the same step as the host | Yes | Not recorded |
| edbahn | `NEON_API_KEY`, `NEON_PROJECT_ID`, `NEON_BRANCH_LIMIT`, `NEON_COMPUTE_LIMIT`, `NEON_NETWORK_LIMIT`, `NEON_STORAGE_LIMIT` | Neon (the usage page; the limits are settings, not secrets) | Not checked | Not checked | Not recorded |
| edbahn | `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_COOKIE_PASSWORD`, `NEXT_PUBLIC_WORKOS_REDIRECT_URI` | WorkOS | Not checked | Not checked | Not recorded |
| edbahn | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe | Not checked | Not checked | Not recorded |
| edbahn | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_TOKEN` | Cloudflare | Not checked | Not checked | Not recorded |
| edbahn | `RESEND_API_KEY` | Resend, key `app-edwind-2026-12`, created 2026-12-30 | Not checked | Not checked | Not recorded |
| edbahn | `RESEND_WEBHOOK_SECRET`, `RESEND_FROM_EMAIL`, `RESEND_SECURITY_EMAIL`, `RESEND_SUPPORT_EMAIL`, `RESEND_TO_EMAIL` | Resend (the four addresses are settings, not secrets; `RESEND_SUPPORT_EMAIL` is no longer read by the code, since 2026-12-31) | Not checked | Not checked | Not recorded |
| edbahn | `GOOGLE_GEMINI_API_KEY`, `GOOGLE_MAPS_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_KEY`, `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI` | Google | Not checked | Not checked | Not recorded |
| edbahn | `MICROSOFT_CALENDAR_CLIENT_ID`, `MICROSOFT_CALENDAR_CLIENT_SECRET`, `MICROSOFT_CALENDAR_REDIRECT_URI`, `MICROSOFT_CALENDAR_TENANT_ID` | Microsoft | Not checked | Not checked | Not recorded |
| edbahn | `SESSION_SECRET` (not set yet; at least 32 characters) | Made for this project by the owner. The keys for sign-in, the chosen organization and sign-up are made from it | To do, in the same step as the host | Yes: everybody signs in once more | Not recorded |
| edbahn | `CALENDAR_TOKEN_ENCRYPTION_KEY` | Made for this project | Not checked | Not checked | Not recorded |
| edbahn | `NEXT_PUBLIC_APP_URL` | A setting, not a secret | | | |
| edbahn | `PLATFORM_ADMIN_USER_IDS` (Production only, since 2026-12-30) | A setting: the accounts allowed into the owner console | Not needed, not a secret | Yes | Not recorded |

## Providers with no Claude key

WorkOS, Stripe, Cloudflare, Resend, Google, Microsoft.

## Exceptions to the 1Password copy rule

None recorded. Whether any of these has a 1Password copy has not been checked.

## To do for ops

- ~~Compare the names the code reads (`process.env.…`) with the names set on the host, and report the differences to the main session.~~ Done 2026-12-29 (M0.7, #16): reported privately. Once the main session agrees the names, this file lists them.
- Decide which variables should be production only. GOMAD's default is production only and Sensitive.
- Record a renewal date for each key that expires.
