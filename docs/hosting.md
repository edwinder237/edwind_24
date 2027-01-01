# Hosting

Kept by ops, in the same step as each hosting change. A retired part is marked retired, never deleted.

First filled by the main session at the GOMAD install (2026-12-28), from the host's and the database's own APIs and from the code. "Not checked" means nobody has looked yet.

| Part | What it is | Where | Region | Why | State |
| --- | --- | --- | --- | --- | --- |
| Web app and API | One Next.js 15 app: pages and 310 API routes | Vercel, project `edbahn` | Washington, D.C. (`iad1`) | As found at install | Live |
| Domains | edbahn.app, www.edbahn.app, edwind.ca, www.edwind.ca | Vercel | | As found at install | Live |
| Database | PostgreSQL 16, through Prisma | Neon, project `edwind-24` | Ohio (`aws-us-east-2`) | As found at install | Live |
| Sign-in | WorkOS AuthKit | WorkOS | Not checked | As found at install | Live |
| Payments | Stripe subscriptions and checkout | Stripe | | As found at install | Live. Reported to run on test keys; not checked |
| Files | Cloudflare R2, through the S3 API | Cloudflare | Not checked | As found at install | Keys are set; use not checked |
| Email | Resend | Resend | Not checked | As found at install | Keys are set; use not checked |
| AI | Google Gemini | Google | | As found at install | Key is set; use not checked |
| Maps | Google Maps | Google | | As found at install | Key is set; use not checked |
| Calendar sync | Google Calendar and Microsoft calendar | Google, Microsoft | | As found at install | Keys are set; use not checked |
| Scheduled jobs | `signup-limits`: clears old sign-up attempt counts, three times a day (00:17, 08:17, 16:17 UTC) | Vercel Schedules (Beta), defined in `vercel.json` | Same as the functions | Keeps the sign-up limits working (#187) | Live since 2026-12-31. Runs checked on 2027-01-01: the first three (12-31 16:17, 01-01 00:17 and 08:17 UTC) all succeeded |

## To look at

- The app and the database are in different regions, so every query crosses from Washington, D.C. to Ohio. `vercel.json` `"regions": ["cle1"]` (Cleveland, next to the database) moves the functions with the release that carries it, once the owner has said yes (M2.7, issue 44). Until then the table above stays as it is.
- No error-alert library is installed and no uptime check is recorded. GOMAD asks for both on every live part.
