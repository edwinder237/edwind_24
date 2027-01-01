# Sign-in rules: sign out everywhere, then automatic sign-out

- **Date:** 2026-12-31
- **Status:** decided by the owner, in the main session.

## The decision

1. First, **"Sign out everywhere"**: for each person in their profile, and for an admin about the people of their organisation.
2. Then, **automatic sign-out**: after 8 hours without activity, and after 7 days at the longest. An organisation can choose strict: 30 minutes and 12 hours. It goes live together with its warning, never before it.
3. All rules about sign-ins live in one module of the tenancy and access service, `src/lib/auth/signIns.js`. Routes and screens only ask there.

Offered and not chosen now: one device at a time, a list of devices, a record of sign-ins. The issue is 306.

## Why

- The owner wants people signed out after a time, to be compliant.
- One place for the rules keeps every route on the same answer.
