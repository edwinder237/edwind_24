# The one plan is approved

- **Date:** 2026-12-28
- **Decided by:** the owner, in the main session ("approved").

## The decision

`docs/plan.md` is the plan for EDWIND: nine epics (M0 to M8) and a Release step, in four waves, across three streams (tenancy and access, back end, front end) plus the platform work.

Approved with it:

- The order of the waves and of the first merges.
- One queue for changes to `package.json` and the lockfile, held by the main session.
- Who owns which files during M1 and from M4 on.
- The sessions, models and effort in the plan's table, including two new sessions (ops and Platform eng) and renaming the subscription session to "Tenancy and access".
- The code deletions the plan lists (unused routes, packages and files). Deleting data, accounts or services still goes to the owner each time.

## Not decided by this approval

Every item marked `needs-owner` in the plan, including: the go for the Back-End session's security fixes (given in that session), the repository's visibility, MUI step 1, the providers for error tracking and background jobs, previews, the hosting settings, and live payments.

## Why

The three sessions each had their own plan, and their work collides in the same files and in the same package files. One plan sets the order, so parallel sessions can go fast without undoing each other.
