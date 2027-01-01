# Sign-out looks OK: sign out everywhere and automatic sign-out

- **Date:** 2027-01-01
- **Status:** decided by the owner, in the main session: "Sign-out looks OK".

## The decision

"Sign out everywhere" and automatic sign-out stay as built (issue 306, pull requests 324 and 347). It follows `2026-12-31-sign-in-rules.md`.

- **Normal:** signed out after 8 hours without use, and after 7 days at the longest.
- **Strict,** chosen per organisation: 30 minutes without use, and 12 hours at the longest.
- A person who belongs to several organisations gets the strictest times of them.
- The rules live in the tenancy and access service (`src/lib/auth/signIns.js`). Routes and screens only ask there.

## Not chosen

One device at a time, a list of devices, a record of sign-ins.

## Why

- The owner wants people signed out after a time, to be compliant, with a warning before it happens.
- One sign-in covers all of a person's organisations, so the strictest one has to count.
