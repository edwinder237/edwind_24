# Status

Kept by pm. Last updated 2026-12-30 by pm.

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
- 2026-12-28 · pm wrote one plan for the three streams in `docs/plan.md`, and the owner approved it.
- 2026-12-28 · The platform owner gets through the subscription lock (pull request 7, M1.2). Checked, security-reviewed, merged with the owner's approval and live: production runs `main` at `32d3d9f`. The owner logged in and confirmed it works.
- 2026-12-30 · The main session now gives the "go" (`docs/decisions/2026-12-30-the-main-session-gives-the-go.md`).
- 2026-12-30 · M0: 8 of 14 done. M1: 7 of 16 (M1.1, M1.2, M1.6a, M1.6, M1.8, M1.10, M1.13). M2: 4 of 9.
- 2026-12-30 · M3 is done, 2 of 2: MUI 5.18 with the free date picker (pull request 150), and the agenda spacing fix (pull request 158).
- 2026-12-30 · The first half of M5.11, a check for names that nothing defines, is live (pull request 156).

## In progress

- M5.9, one checked list of environment variables: the first half is being built.
- M5.10, one error shape: the first half is in review (pull request 159).
- Ready and waiting for the owner's invitation test (#70): pull requests 81 (M2.5, part B), 82 (calendar) and 83 (M1.9).

## Next

- The rest of wave 1 in `docs/plan.md`: M0 (a protected `main`, M0.2, is still open), M1 and M2.

## Blocked

Nothing.

## Waiting on the owner

Questions for the owner are the open issues labelled `needs-owner`. New sign-ups are paused, by the owner's choice.

1. The invitation test (#70).
2. The rest is in "Waiting on the owner" in `docs/plan.md`.
3. Finish checkout for the organisations the old code had marked canceled. Their names are not written here: the repository is public.
