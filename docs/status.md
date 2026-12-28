# Status

Kept by pm. Last updated 2026-12-28 by the main session.

## Done

- 2026-12-28 · Organisations are no longer locked out when Stripe doesn't know a stored subscription ID (pull request 3).
- 2026-12-28 · Production installs again: `@mui/x-tree-view` is pinned to a published version (pull request 4).
- 2026-12-28 · Production is live from `main` at `a6ebd3d`, on edbahn.app and edwind.ca. The deploy is confirmed. The login itself has not been tested by a person.
- 2026-12-28 · MUI assessed: 5.14.8 today, 9.6.0 is the latest. Upgrade in stages; don't switch library.
- 2026-12-28 · GOMAD v3.1 installed as a light install.
- 2026-12-28 · The backend report is finished. It is private to the owner.
- 2026-12-28 · The owner decided the repository stays public for now.
- 2026-12-28 · The owner approved the GOMAD install; it is merged (pull request 5).
- 2026-12-28 · Customers can no longer assign the platform owner role (pull request 6, M1.1). Checked, security-reviewed, merged and live: production runs `main` at `b7a58f8`.
- 2026-12-28 · pm wrote one plan for the three streams in `docs/plan.md`. It waits for the owner's approval.
- 2026-12-28 · The platform owner gets through the subscription lock (pull request 7, M1.2). Checked, security-reviewed, merged with the owner's approval and live: production runs `main` at `32d3d9f`. The owner logged in and confirmed it works.

## In progress

- A follow-up to how role changes are saved, by the Tenancy and access session, as its next pull request.

## Next

- The owner reads and approves `docs/plan.md` (written by pm on 2026-12-28 from the three sessions' plans).
- Then wave 1: M0 (the check on every pull request and a protected `main` first), M1, M2, and M3 on its go.

## Blocked

Nothing.

## Waiting on the owner

Until the `needs-owner` label exists, these are listed here.

1. Say "go" in the Back-End session for its security fixes. It has not started.
2. Approve the plan in `docs/plan.md`. Its "Waiting on the owner" section lists the rest.
3. Go or no-go on MUI step 1.
4. Finish checkout for the organisations the old code had marked canceled. Their names are not written here: the repository is public.
