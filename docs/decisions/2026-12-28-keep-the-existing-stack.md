# Keep the stack as it is

- **Date:** 2026-12-28
- **Status:** recorded as found at the GOMAD install. Nothing changes.

## The decision

EDWIND keeps the services it already runs on. GOMAD lets a project swap its default stack for an equivalent when that is recorded.

| Job | GOMAD's default | EDWIND |
| --- | --- | --- |
| Hosting | Vercel | Vercel |
| Database | Neon | Neon |
| Sign-in | Clerk | WorkOS AuthKit |
| Payments | none named | Stripe |
| Files | none named | Cloudflare R2 |
| Email | none named | Resend |
| Board | Zube | GitHub issues and labels |

## Why

The app is live on these services. Changing any of them is an architecture change, which goes to the owner first.
